/* Progressive tools for the static readers. The document remains usable without this file. */
(() => {
  'use strict';

  const normalizeText = (value) => String(value || '').replace(/\s+/gu, ' ').trim();
  const clamp = (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value));

  function createStorage(getStorage) {
    const memory = new Map();
    return {
      get(key) {
        if (memory.has(key)) return memory.get(key);
        try { return getStorage().getItem(key); } catch (_) { return null; }
      },
      set(key, value) {
        memory.set(key, String(value));
        try { getStorage().setItem(key, String(value)); return true; } catch (_) { return false; }
      },
      remove(key) {
        memory.set(key, null);
        try { getStorage().removeItem(key); return true; } catch (_) { return false; }
      },
      keys(prefix) {
        const keys = new Set();
        try {
          const stored = getStorage();
          for (let index = 0; index < stored.length; index++) {
            const key = stored.key(index);
            if (key?.startsWith(prefix)) keys.add(key);
          }
        } catch (_) { /* Storage may be unavailable. Include in-memory saves below. */ }
        for (const [key, value] of memory) {
          if (key.startsWith(prefix)) {
            if (value === null) keys.delete(key);
            else keys.add(key);
          }
        }
        return keys;
      },
      clearCache() { memory.clear(); },
      forgetCached(key) { memory.delete(key); }
    };
  }

  function readPreferences(storage) {
    const font = Number(storage.get('reader:font'));
    const width = Number(storage.get('reader:width'));
    const family = storage.get('reader:ff');
    return {
      font: Number.isFinite(font) && font >= 0.85 && font <= 1.6 ? font : 1.125,
      width: [65, 75, 85].includes(width) ? width : 75,
      family: ['serif', 'sans', 'news'].includes(family) ? family : 'serif',
      texture: storage.get('reader:bg') !== 'off',
      autoHide: storage.get('reader:autohide') === 'on'
    };
  }

  function readPosition(raw, documentId) {
    try {
      const value = JSON.parse(raw);
      if (!value || value.version !== 1 || value.documentId !== documentId ||
          typeof value.anchor !== 'string' || !value.anchor || value.anchor.length > 256 ||
          !Number.isFinite(value.offset) || !Number.isFinite(value.progress)) return null;
      return {
        ...value,
        offset: clamp(value.offset, 0, 1),
        progress: clamp(value.progress, 0, 1),
        title: typeof value.title === 'string' ? value.title.slice(0, 180) : 'your saved passage'
      };
    } catch (_) { return null; }
  }

  // Search is literal, case-insensitive, and independent of inline Markdown formatting.
  // Preserve correct snippet boundaries even when Unicode lowercasing changes string length.
  function findLiteralRange(text, query, foldedText = text.toLowerCase()) {
    const needle = query.toLowerCase();
    if (!needle) return null;
    const start = foldedText.indexOf(needle);
    if (start < 0) return null;
    const end = start + needle.length;
    if (foldedText.length === text.length) return { start, end };
    let foldedOffset = 0;
    let originalOffset = 0;
    let originalStart = null;
    for (const character of text) {
      const nextFoldedOffset = foldedOffset + character.toLowerCase().length;
      if (originalStart === null && nextFoldedOffset > start) originalStart = originalOffset;
      originalOffset += character.length;
      if (nextFoldedOffset >= end) return { start: originalStart, end: originalOffset };
      foldedOffset = nextFoldedOffset;
    }
    return null;
  }

  function makeExcerpt(text, range, context = 90) {
    const start = Math.max(0, range.start - context);
    const end = Math.min(text.length, range.end + context);
    return {
      before: (start ? '…' : '') + text.slice(start, range.start),
      match: text.slice(range.start, range.end),
      after: text.slice(range.end, end) + (end < text.length ? '…' : '')
    };
  }

  function initialize(document) {
    const reader = document.getElementById('reader');
    const header = document.getElementById('siteHeader');
    const actions = document.querySelector('.header-actions');
    const documentId = document.body.dataset.documentId;
    if (!reader || !header || !actions || !['thesis', 'outline', 'summary'].includes(documentId)) return;

    const storage = createStorage(() => window.localStorage);
    const root = document.documentElement;
    root.classList.add('reader-enhanced');
    const tocPanel = document.getElementById('tocPanel');
    if (tocPanel && window.matchMedia('(max-width: 1050px)').matches) tocPanel.open = false;
    const positionKey = `reader:position:${documentId}`;
    const dialogs = new Map();
    let preferences = readPreferences(storage);
    let currentDialog = null;
    let maySavePosition = false;
    let userScrollIntentUntil = 0;
    let bookmarkFragment = window.location.hash;
    let saveTimer = null;
    let scrollFrame = null;
    let previousHeaderY = window.scrollY;
    let activeHeading = null;
    let highlightedPassage = null;
    let highlightTimer = null;
    let lastProgress = 0;

    function element(tag, className, text) {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    }

    function button(text, id, className = 'reader-tool-button') {
      const node = element('button', className, text);
      node.type = 'button';
      if (id) node.id = id;
      return node;
    }

    const announcement = element('div', 'reader-sr-only');
    announcement.id = 'readerAnnounce';
    announcement.setAttribute('role', 'status');
    announcement.setAttribute('aria-live', 'polite');
    document.body.append(announcement);
    const announce = (message) => { announcement.textContent = message; };

    const tools = element('div', 'reader-tools');
    tools.setAttribute('role', 'group');
    tools.setAttribute('aria-label', 'Reading tools');
    actions.append(tools);

    function makeDialog(id, title, closeLabel) {
      const dialog = element('dialog', 'reader-dialog');
      dialog.id = id;
      const heading = element('div', 'reader-dialog-heading');
      const titleNode = element('h2', '', title);
      titleNode.id = `${id}Title`;
      dialog.setAttribute('aria-labelledby', titleNode.id);
      const close = button('Close', '', 'reader-close-button');
      close.setAttribute('aria-label', closeLabel);
      close.addEventListener('click', () => closeDialog(dialog));
      heading.append(titleNode, close);
      const body = element('div', 'reader-dialog-body');
      dialog.append(heading, body);
      document.body.append(dialog);
      dialogs.set(dialog, { trigger: null, restoreFocus: true });
      // Search inputs otherwise consume the first Escape to clear their value.
      // One Escape consistently closes any reader dialog and restores its trigger.
      dialog.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !event.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          closeDialog(dialog);
        }
      }, true);
      dialog.addEventListener('close', () => {
        const state = dialogs.get(dialog);
        if (state.trigger) state.trigger.setAttribute('aria-expanded', 'false');
        if (currentDialog === dialog) currentDialog = null;
        root.classList.toggle('reader-modal-open', [...dialogs.keys()].some((item) => item.open));
        if (state.restoreFocus && state.trigger?.isConnected) state.trigger.focus({ preventScroll: true });
      });
      // Clicking the backdrop closes the dialog; a drag ending outside does not.
      let startedOnBackdrop = false;
      dialog.addEventListener('pointerdown', (event) => {
        const rect = dialog.getBoundingClientRect();
        startedOnBackdrop = event.target === dialog &&
          (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom);
      });
      dialog.addEventListener('click', (event) => {
        if (startedOnBackdrop && event.target === dialog) closeDialog(dialog);
        startedOnBackdrop = false;
      });
      return { dialog, body, title: titleNode };
    }

    function openDialog(dialog, trigger, focusTarget) {
      if (typeof dialog.showModal !== 'function') return false;
      if (currentDialog && currentDialog !== dialog) closeDialog(currentDialog, false);
      if (!dialog.open) {
        const state = dialogs.get(dialog);
        state.trigger = trigger || document.activeElement;
        state.restoreFocus = true;
        try { dialog.showModal(); } catch (_) { return false; }
        currentDialog = dialog;
        root.classList.add('reader-modal-open');
        state.trigger?.setAttribute('aria-expanded', 'true');
        header.classList.remove('reader-header-hidden');
      }
      if (focusTarget) focusTarget.focus({ preventScroll: true });
      return true;
    }

    function closeDialog(dialog, restoreFocus = true) {
      dialogs.get(dialog).restoreFocus = restoreFocus;
      if (dialog.open) dialog.close();
    }

    function dialogTrigger(text, id, dialog) {
      const trigger = button(text, id);
      trigger.setAttribute('aria-haspopup', 'dialog');
      trigger.setAttribute('aria-controls', dialog.id);
      trigger.setAttribute('aria-expanded', 'false');
      tools.append(trigger);
      return trigger;
    }

    function hashTarget(hash) {
      try { return document.getElementById(decodeURIComponent(hash.replace(/^#/, ''))); }
      catch (_) { return null; }
    }

    function focusPassage(target) {
      if (!target.hasAttribute('tabindex')) {
        target.setAttribute('tabindex', '-1');
        target.addEventListener('blur', () => target.removeAttribute('tabindex'), { once: true });
      }
      target.focus({ preventScroll: true });
    }

    function navigateTo(target, dialog) {
      if (!target || !reader.contains(target)) return;
      if (dialog) closeDialog(dialog, false);
      maySavePosition = true;
      const hash = `#${encodeURIComponent(target.id)}`;
      bookmarkFragment = hash;
      userScrollIntentUntil = 0;
      try { if (window.location.hash !== hash) window.history.pushState(null, '', hash); }
      catch (_) { window.location.hash = hash; }
      // Wait for the modal scroll lock to be released before positioning the passage.
      requestAnimationFrame(() => {
        const offset = Math.min(header.getBoundingClientRect().height + 16, window.innerHeight / 3);
        window.scrollTo({ top: Math.max(0, target.getBoundingClientRect().top + window.scrollY - offset), behavior: 'instant' });
        focusPassage(target);
        if (highlightedPassage) highlightedPassage.classList.remove('reader-passage-current');
        highlightedPassage = target;
        target.classList.add('reader-passage-current');
        clearTimeout(highlightTimer);
        highlightTimer = setTimeout(() => target.classList.remove('reader-passage-current'), 2200);
        updateProgress();
        scheduleSave();
      });
    }

    // Assign each text node to its nearest reading block. A list item containing a
    // paragraph is not indexed a second time, and inline emphasis cannot split a match.
    const blockSelector = 'h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,td,th,dt,dd,figcaption';
    const textByBlock = new Map();
    const walker = document.createTreeWalker(reader, NodeFilter.SHOW_TEXT);
    let textNode;
    while ((textNode = walker.nextNode())) {
      const parent = textNode.parentElement;
      if (!parent || parent.closest('script,style,.footnote-ref,.footnote-backref,.heading-permalink,.related-reading,.outline-map-link,[data-reader-exclude]')) continue;
      const block = parent.closest(blockSelector);
      if (!block || !reader.contains(block)) continue;
      if (!textByBlock.has(block)) textByBlock.set(block, []);
      textByBlock.get(block).push(textNode.nodeValue);
    }
    const occupiedIds = new Set([...document.querySelectorAll('[id]')].map((node) => node.id));
    function fallbackId(text) {
      let hash = 2166136261;
      for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
      const base = `passage-${(hash >>> 0).toString(36)}`;
      let candidate = base;
      let occurrence = 2;
      while (occupiedIds.has(candidate)) candidate = `${base}-${occurrence++}`;
      occupiedIds.add(candidate);
      return candidate;
    }
    const sectionStack = [];
    const passages = [];
    for (const [node, chunks] of textByBlock) {
      const text = normalizeText(chunks.join(''));
      if (!text) continue;
      if (!node.id) node.id = fallbackId(text);
      if (/^H[1-6]$/.test(node.tagName)) {
        const level = Number(node.tagName.slice(1));
        sectionStack.length = level;
        sectionStack[level - 1] = normalizeText(node.textContent);
      }
      passages.push({ node, text, folded: text.toLowerCase(), section: sectionStack.filter(Boolean).slice(-2).join(' › ') });
    }
    const headings = passages.filter((passage) => /^H[1-6]$/.test(passage.node.tagName));
    const headingLinks = new Map();
    function trackHeadingLink(link) {
      const target = hashTarget(link.getAttribute('href'));
      if (!target || !reader.contains(target)) return;
      if (!headingLinks.has(target.id)) headingLinks.set(target.id, []);
      headingLinks.get(target.id).push(link);
    }
    document.querySelectorAll('#toc a[href^="#"]').forEach(trackHeadingLink);

    // Full-document search with a bounded DOM result list.
    const search = makeDialog('readerSearchDialog', 'Search this document', 'Close search');
    const searchButton = dialogTrigger('Search', 'readerSearchToggle', search.dialog);
    const searchLabel = element('label', 'reader-field-label', 'Find words or a phrase');
    searchLabel.htmlFor = 'readerSearchInput';
    const searchInput = element('input', 'reader-input');
    searchInput.type = 'search';
    searchInput.id = 'readerSearchInput';
    searchInput.maxLength = 200;
    searchInput.autocomplete = 'off';
    searchInput.spellcheck = false;
    searchInput.placeholder = 'Search the entire document';
    const searchStatus = element('p', 'reader-status', 'Search words or an exact phrase. Matching ignores capitalization.');
    searchStatus.id = 'readerSearchStatus';
    searchStatus.setAttribute('role', 'status');
    searchStatus.setAttribute('aria-live', 'polite');
    const searchResults = element('ol', 'reader-search-results');
    searchResults.id = 'readerSearchResults';
    const searchMore = button('Show more results', 'readerSearchMore');
    searchMore.hidden = true;
    search.body.append(searchLabel, searchInput, searchStatus, searchResults, searchMore);
    let searchMatches = [];
    let shownMatches = 0;
    let searchTimer;
    const batchSize = 20;

    function appendResults() {
      const fragment = document.createDocumentFragment();
      const end = Math.min(shownMatches + batchSize, searchMatches.length);
      for (let index = shownMatches; index < end; index++) {
        const { passage, range } = searchMatches[index];
        const item = element('li');
        const link = element('a', 'reader-search-result');
        link.href = `#${encodeURIComponent(passage.node.id)}`;
        link.dataset.readerTarget = passage.node.id;
        const context = element('span', 'reader-result-context', passage.section || 'Document');
        const snippet = element('span', 'reader-result-snippet');
        const excerpt = makeExcerpt(passage.text, range);
        snippet.append(document.createTextNode(excerpt.before), element('mark', '', excerpt.match), document.createTextNode(excerpt.after));
        link.append(context, snippet);
        item.append(link);
        fragment.append(item);
      }
      shownMatches = end;
      searchResults.append(fragment);
      searchMore.hidden = shownMatches >= searchMatches.length;
      if (!searchMore.hidden) searchMore.textContent = `Show ${Math.min(batchSize, searchMatches.length - shownMatches)} more results`;
      searchStatus.textContent = searchMatches.length
        ? `${searchMatches.length} matching ${searchMatches.length === 1 ? 'passage' : 'passages'}. Showing ${shownMatches}.`
        : 'No passages match. Try a different word or a shorter phrase.';
    }

    function runSearch() {
      clearTimeout(searchTimer);
      const query = normalizeText(searchInput.value);
      searchResults.replaceChildren();
      searchMatches = [];
      shownMatches = 0;
      searchMore.hidden = true;
      if (!query) {
        searchStatus.textContent = 'Search words or an exact phrase. Matching ignores capitalization.';
        return;
      }
      for (const passage of passages) {
        const range = findLiteralRange(passage.text, query, passage.folded);
        if (range) searchMatches.push({ passage, range });
      }
      appendResults();
    }
    searchInput.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(runSearch, 140);
    });
    searchInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); runSearch(); searchResults.querySelector('a')?.focus(); }
    });
    searchMore.addEventListener('click', appendResults);
    searchResults.addEventListener('click', (event) => {
      const link = event.target.closest('a[data-reader-target]');
      if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigateTo(document.getElementById(link.dataset.readerTarget), search.dialog);
    });
    searchButton.addEventListener('click', () => openDialog(search.dialog, searchButton, searchInput));

    // The static <details> TOC is always available. The dialog keeps mobile navigation
    // close at hand without scrolling away from the current passage.
    const contents = makeDialog('readerContentsDialog', 'Contents', 'Close contents');
    const contentsButton = dialogTrigger('Contents', 'readerContentsToggle', contents.dialog);
    const contentsLabel = element('label', 'reader-field-label', 'Filter sections');
    contentsLabel.htmlFor = 'readerContentsFilter';
    const contentsFilter = element('input', 'reader-input');
    contentsFilter.type = 'search';
    contentsFilter.id = 'readerContentsFilter';
    contentsFilter.placeholder = 'Find a chapter or section';
    const contentsStatus = element('p', 'reader-status');
    contentsStatus.setAttribute('role', 'status');
    const contentsNav = element('nav');
    contentsNav.setAttribute('aria-label', 'Document sections');
    const contentsList = element('ul', 'reader-contents-list');
    const contentsItems = [];
    for (const source of document.querySelectorAll('#toc a[href^="#"]')) {
      const target = hashTarget(source.getAttribute('href'));
      if (!target || !reader.contains(target)) continue;
      const item = element('li');
      const link = element('a', '', normalizeText(source.textContent));
      link.href = source.getAttribute('href');
      link.dataset.readerTarget = target.id;
      item.style.setProperty('--section-level', String(Math.max(0, Number(target.tagName.slice(1)) - 2)));
      item.append(link);
      contentsList.append(item);
      contentsItems.push({ item, text: normalizeText(source.textContent).toLowerCase() });
      trackHeadingLink(link);
    }
    contentsStatus.textContent = `${contentsItems.length} sections`;
    contentsNav.append(contentsList);
    contents.body.append(contentsLabel, contentsFilter, contentsStatus, contentsNav);
    contentsFilter.addEventListener('input', () => {
      const query = normalizeText(contentsFilter.value).toLowerCase();
      let count = 0;
      for (const { item, text } of contentsItems) {
        item.hidden = !text.includes(query);
        if (!item.hidden) count++;
      }
      contentsStatus.textContent = count ? `${count} matching ${count === 1 ? 'section' : 'sections'}` : 'No sections match.';
    });
    contentsList.addEventListener('click', (event) => {
      const link = event.target.closest('a[data-reader-target]');
      if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigateTo(document.getElementById(link.dataset.readerTarget), contents.dialog);
    });
    contentsButton.addEventListener('click', () => openDialog(contents.dialog, contentsButton, contentsFilter));

    // Preferences retain the original reader keys and work even when storage is denied.
    const settings = makeDialog('readerSettingsDialog', 'Reader settings', 'Close reader settings');
    const settingsButton = dialogTrigger('Aa', 'readerSettingsToggle', settings.dialog);
    settingsButton.setAttribute('aria-label', 'Reader settings');
    function settingGroup(title) {
      const fieldset = element('fieldset', 'reader-setting-group');
      fieldset.append(element('legend', '', title));
      settings.body.append(fieldset);
      return fieldset;
    }
    const fontGroup = settingGroup('Font family');
    const familyButtons = [];
    for (const [value, label] of [['serif', 'Serif'], ['sans', 'Sans'], ['news', 'News']]) {
      const choice = button(label);
      choice.dataset.readerFamily = value;
      choice.addEventListener('click', () => changePreference('reader:ff', value));
      fontGroup.append(choice);
      familyButtons.push(choice);
    }
    const sizeGroup = settingGroup('Text size');
    const smaller = button('A−', 'readerFontDecrease');
    smaller.setAttribute('aria-label', 'Decrease text size');
    const larger = button('A+', 'readerFontIncrease');
    larger.setAttribute('aria-label', 'Increase text size');
    const sizeValue = element('output', 'reader-size-value');
    sizeValue.setAttribute('aria-live', 'polite');
    sizeGroup.append(smaller, sizeValue, larger);
    smaller.addEventListener('click', () => changePreference('reader:font', String(clamp(Math.round((preferences.font - 0.05) * 1000) / 1000, 0.85, 1.6))));
    larger.addEventListener('click', () => changePreference('reader:font', String(clamp(Math.round((preferences.font + 0.05) * 1000) / 1000, 0.85, 1.6))));
    const widthGroup = settingGroup('Reading width');
    const widthButtons = [];
    for (const [value, label] of [[65, 'Narrow'], [75, 'Normal'], [85, 'Wide']]) {
      const choice = button(label);
      choice.dataset.readerWidth = String(value);
      choice.addEventListener('click', () => changePreference('reader:width', String(value)));
      widthGroup.append(choice);
      widthButtons.push(choice);
    }
    const displayGroup = settingGroup('Display');
    function checkbox(label, id, key) {
      const wrapper = element('label', 'reader-checkbox-label');
      const input = element('input');
      input.type = 'checkbox';
      input.id = id;
      input.addEventListener('change', () => changePreference(key, input.checked ? 'on' : 'off'));
      wrapper.append(input, document.createTextNode(label));
      displayGroup.append(wrapper);
      return input;
    }
    const textureCheckbox = checkbox('Background texture', 'readerTexture', 'reader:bg');
    const autoHideCheckbox = checkbox('Hide header while scrolling down', 'readerAutoHide', 'reader:autohide');
    const resetButton = button('Reset reader settings', 'readerReset');
    settings.body.append(resetButton);
    settingsButton.addEventListener('click', () => openDialog(settings.dialog, settingsButton, familyButtons[0]));

    const families = {
      serif: 'Literata, Georgia, Cambria, "Times New Roman", serif',
      sans: 'Inter, system-ui, -apple-system, "Segoe UI", sans-serif',
      news: 'Newsreader, "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif'
    };
    function applyPreferences() {
      reader.style.setProperty('--reader-font', `${preferences.font}rem`);
      reader.style.setProperty('--reader-width', `${preferences.width}ch`);
      reader.style.setProperty('--reader-ff', families[preferences.family]);
      root.dataset.readerTexture = preferences.texture ? 'on' : 'off';
      if (!preferences.autoHide) header.classList.remove('reader-header-hidden');
      familyButtons.forEach((choice) => choice.setAttribute('aria-pressed', String(choice.dataset.readerFamily === preferences.family)));
      widthButtons.forEach((choice) => choice.setAttribute('aria-pressed', String(Number(choice.dataset.readerWidth) === preferences.width)));
      sizeValue.textContent = `${Math.round(preferences.font * 100)}%`;
      smaller.disabled = preferences.font <= 0.85;
      larger.disabled = preferences.font >= 1.6;
      textureCheckbox.checked = preferences.texture;
      autoHideCheckbox.checked = preferences.autoHide;
    }
    function changePreference(key, value) {
      const position = capturePosition();
      const wasInDocument = window.scrollY > reader.getBoundingClientRect().top + window.scrollY;
      storage.set(key, value);
      preferences = readPreferences(storage);
      applyPreferences();
      requestAnimationFrame(() => {
        if (wasInDocument && position) restorePosition(position, false);
        updateProgress();
      });
    }
    resetButton.addEventListener('click', () => {
      const position = capturePosition();
      for (const [key, value] of Object.entries({ 'reader:font': '1.125', 'reader:width': '75', 'reader:ff': 'serif', 'reader:bg': 'on', 'reader:autohide': 'off' })) storage.set(key, value);
      preferences = readPreferences(storage);
      applyPreferences();
      if (window.scrollY > reader.offsetTop && position) requestAnimationFrame(() => restorePosition(position, false));
      announce('Reader settings reset.');
    });
    applyPreferences();

    const themeButton = button('Dark', 'readerThemeToggle');
    tools.append(themeButton);
    const colorPreference = window.matchMedia('(prefers-color-scheme: dark)');
    function applyTheme() {
      const saved = storage.get('theme');
      const dark = saved === 'dark' || (saved !== 'light' && colorPreference.matches);
      root.classList.toggle('dark', dark);
      root.classList.toggle('light', !dark);
      root.style.colorScheme = dark ? 'dark' : 'light';
      themeButton.textContent = dark ? 'Light' : 'Dark';
      themeButton.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
      themeButton.setAttribute('aria-pressed', String(dark));
    }
    themeButton.addEventListener('click', () => {
      storage.set('theme', root.classList.contains('dark') ? 'light' : 'dark');
      applyTheme();
    });
    colorPreference.addEventListener?.('change', applyTheme);
    applyTheme();

    // A note preview preserves the reading place; the ordinary note and return links
    // remain in the document for browser navigation, printing, and JavaScript-free use.
    const note = makeDialog('readerNoteDialog', 'Footnote', 'Close footnote');
    const noteContent = element('div', 'reader-note-content');
    const noteFooter = element('div', 'reader-note-footer');
    const noteGoTo = element('a', 'reader-tool-button', 'Go to footnote in text');
    noteGoTo.id = 'readerNoteGoTo';
    const noteClose = button('Close and return');
    noteClose.addEventListener('click', () => closeDialog(note.dialog));
    noteFooter.append(noteGoTo, noteClose);
    note.body.append(noteContent, noteFooter);
    reader.addEventListener('click', (event) => {
      const link = event.target.closest('a[href^="#"]');
      if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !link.closest('.footnote-ref')) return;
      const target = hashTarget(link.getAttribute('href'));
      if (!target || !reader.contains(target) || !target.classList.contains('footnote-item')) return;
      const clone = target.cloneNode(true);
      clone.querySelectorAll('.footnote-backref').forEach((backlink) => backlink.remove());
      clone.removeAttribute('id');
      clone.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
      noteContent.replaceChildren(...clone.childNodes);
      note.title.textContent = `Footnote ${normalizeText(link.textContent).replace(/[\[\]]/g, '')}`;
      noteGoTo.href = link.getAttribute('href');
      noteGoTo.dataset.readerTarget = target.id;
      if (openDialog(note.dialog, link, noteClose)) event.preventDefault();
    });
    noteGoTo.addEventListener('click', (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigateTo(document.getElementById(noteGoTo.dataset.readerTarget), note.dialog);
    });

    // Save an anchor and the fraction through that block, never an absolute page pixel.
    const progressTrack = element('progress', 'reader-progress');
    progressTrack.id = 'readerProgress';
    progressTrack.max = 100;
    progressTrack.value = 0;
    progressTrack.setAttribute('aria-label', 'Reading progress');
    header.append(progressTrack);
    const sessionTools = element('div', 'reader-session-tools');
    const progressText = element('span', 'reader-progress-text', '0% read');
    progressText.id = 'readerProgressText';
    const resume = button('Resume reading', 'readerResume');
    resume.hidden = true;
    sessionTools.append(progressText, resume);
    header.insertAdjacentElement('afterend', sessionTools);

    function probeOffset() {
      return Math.min(header.getBoundingClientRect().height + 24, window.innerHeight / 3);
    }
    function nearestPassage(items, y) {
      let low = 0;
      let high = items.length;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (items[middle].node.getBoundingClientRect().top <= y) low = middle + 1;
        else high = middle;
      }
      return items[Math.max(0, low - 1)] || null;
    }
    // Independent keys allow saves to different passages from concurrent tabs.
    const bookmarkPrefix = `reader:bookmark:${documentId}:`;
    const bookmarks = makeDialog('readerBookmarksDialog', 'Bookmarks', 'Close bookmarks');
    const bookmarkToggle = dialogTrigger('Bookmarks', 'readerBookmarksToggle', bookmarks.dialog);
    const bookmarkSection = element('p', 'reader-result-context');
    const bookmarkExcerpt = element('blockquote', 'reader-bookmark-excerpt');
    const bookmarkLabel = element('label', 'reader-field-label', 'Bookmark name (optional)');
    const bookmarkName = element('input', 'reader-input');
    bookmarkName.id = bookmarkLabel.htmlFor = 'readerBookmarkName';
    bookmarkName.maxLength = 120;
    const bookmarkSave = button('Save passage', 'readerBookmarkSave');
    const copyLink = button('Copy passage link', 'readerBookmarkCopy');
    const bookmarkActions = element('div', 'reader-bookmark-actions');
    bookmarkActions.append(bookmarkSave, copyLink);
    const manualLink = element('input', 'reader-input');
    manualLink.readOnly = true;
    manualLink.hidden = true;
    manualLink.setAttribute('aria-label', 'Passage link to copy');
    const bookmarkStatus = element('p', 'reader-status');
    bookmarkStatus.setAttribute('role', 'status');
    const bookmarkList = element('ul', 'reader-search-results reader-bookmarks');
    bookmarks.body.append(element('h3', '', 'Current passage'), bookmarkSection, bookmarkExcerpt,
      bookmarkLabel, bookmarkName, bookmarkActions, bookmarkStatus, manualLink,
      element('h3', '', 'Saved in this document'), bookmarkList);
    let currentPassage;

    function previewText(text) {
      return text.length <= 160 ? text : text.slice(0, 160).replace(/\s+\S*$/, '') + '…';
    }
    function refreshBookmarkList() {
      const keys = storage.keys(bookmarkPrefix);
      const fragment = document.createDocumentFragment();
      for (const passage of passages) {
        const key = bookmarkPrefix + passage.node.id;
        if (!keys.has(key)) continue;
        const item = element('li');
        const link = element('a', 'reader-search-result');
        link.href = `#${encodeURIComponent(passage.node.id)}`;
        const name = storage.get(key);
        link.append(element('span', 'reader-result-context', name || passage.section || 'Passage'),
          element('span', 'reader-result-snippet', previewText(passage.text)));
        link.addEventListener('click', (event) => {
          if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          navigateTo(passage.node, bookmarks.dialog);
        });
        const remove = button('Remove');
        remove.setAttribute('aria-label', `Remove bookmark: ${name || previewText(passage.text)}`);
        remove.addEventListener('click', () => {
          const next = item.nextElementSibling || item.previousElementSibling;
          const nextHash = next?.querySelector('a')?.hash;
          const persisted = storage.remove(key);
          if (passage === currentPassage) bookmarkName.value = '';
          refreshBookmarkList();
          const nextLink = [...bookmarkList.querySelectorAll('a')].find((other) => other.hash === nextHash);
          (nextLink || bookmarkName).focus();
          bookmarkStatus.textContent = persisted ? 'Bookmark removed.' : 'Bookmark removed for this visit. Browser storage is unavailable.';
        });
        item.append(link, remove);
        fragment.append(item);
      }
      if (!fragment.childElementCount) fragment.append(element('li', 'reader-status', 'No saved passages yet.'));
      bookmarkList.replaceChildren(fragment);
      updateSaveButton();
    }
    function updateSaveButton() {
      const previous = storage.get(bookmarkPrefix + currentPassage.node.id);
      const name = bookmarkName.value.trim();
      bookmarkSave.disabled = previous === name;
      bookmarkSave.textContent = previous === null ? 'Save passage' : previous === name ? 'Saved' : 'Update name';
    }
    bookmarkName.addEventListener('input', updateSaveButton);
    bookmarkSave.addEventListener('click', () => {
      const persisted = storage.set(bookmarkPrefix + currentPassage.node.id, bookmarkName.value.trim());
      refreshBookmarkList();
      bookmarkStatus.textContent = persisted ? 'Bookmark saved in this browser.' : 'Saved for this visit. Browser storage is unavailable.';
      bookmarkName.focus();
    });
    bookmarkName.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        bookmarkSave.click();
      }
    });
    copyLink.addEventListener('click', async () => {
      const url = new URL(window.location.href);
      url.hash = encodeURIComponent(currentPassage.node.id);
      try {
        await navigator.clipboard.writeText(url.href);
        bookmarkStatus.textContent = 'Passage link copied.';
      } catch (_) {
        if (!bookmarks.dialog.open) return;
        manualLink.value = url.href;
        manualLink.hidden = false;
        manualLink.focus();
        manualLink.select();
        bookmarkStatus.textContent = 'Copy the selected passage link.';
      }
    });
    function selectedPassage() {
      const selection = window.getSelection();
      const start = selection?.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0).startContainer : null;
      const block = (start?.nodeType === Node.ELEMENT_NODE ? start : start?.parentElement)?.closest(blockSelector);
      return block && passages.find((passage) => passage.node === block);
    }
    function visibleLinkedPassage() {
      if (!bookmarkFragment) return null;
      const target = hashTarget(bookmarkFragment);
      if (!target) return null;
      const bounds = target.getBoundingClientRect();
      if (bounds.top >= window.innerHeight || bounds.bottom <= header.getBoundingClientRect().bottom) return null;
      return passages.find((passage) => passage.node === target);
    }
    // Some browsers collapse a text selection when a toolbar button takes focus.
    let pointerSelection;
    bookmarkToggle.addEventListener('pointerdown', () => { pointerSelection = selectedPassage(); });
    bookmarkToggle.addEventListener('click', (event) => {
      currentPassage = (event.detail && pointerSelection) || selectedPassage() ||
        visibleLinkedPassage() || nearestPassage(passages, probeOffset());
      pointerSelection = null;
      if (!currentPassage) return;
      bookmarkSection.textContent = currentPassage.section;
      bookmarkExcerpt.textContent = previewText(currentPassage.text);
      bookmarkName.value = storage.get(bookmarkPrefix + currentPassage.node.id) || '';
      bookmarkStatus.textContent = 'To choose another passage, select its text in the reader.';
      manualLink.hidden = true;
      refreshBookmarkList();
      openDialog(bookmarks.dialog, bookmarkToggle, bookmarkName);
    });
    function capturePosition() {
      const passage = nearestPassage(passages, probeOffset());
      if (!passage) return null;
      const rect = passage.node.getBoundingClientRect();
      return {
        version: 1,
        documentId,
        anchor: passage.node.id,
        offset: clamp((probeOffset() - rect.top) / Math.max(1, rect.height), 0, 1),
        progress: lastProgress,
        title: passage.section || passage.text.slice(0, 100),
        updatedAt: Date.now()
      };
    }
    function restorePosition(position, focus = true) {
      const target = document.getElementById(position.anchor);
      if (!target || !reader.contains(target)) return false;
      const rect = target.getBoundingClientRect();
      window.scrollTo({ top: Math.max(0, rect.top + window.scrollY + rect.height * position.offset - probeOffset()), behavior: 'instant' });
      if (focus) focusPassage(target);
      updateProgress();
      return true;
    }
    const savedPosition = readPosition(storage.get(positionKey), documentId);
    const savedTarget = savedPosition && document.getElementById(savedPosition.anchor);
    if (savedPosition && savedTarget && reader.contains(savedTarget) && savedPosition.progress > 0.002) {
      resume.hidden = false;
      resume.textContent = `Resume reading · ${Math.round(savedPosition.progress * 100)}%`;
      resume.title = savedPosition.title;
      resume.setAttribute('aria-label', `Resume reading at ${savedPosition.title}, ${Math.round(savedPosition.progress * 100)} percent`);
      resume.addEventListener('click', () => {
        maySavePosition = true;
        if (restorePosition(savedPosition)) {
          resume.hidden = true;
          announce('Returned to your saved reading place.');
          scheduleSave();
        }
      });
    }

    function savePosition() {
      clearTimeout(saveTimer);
      if (!maySavePosition || currentDialog) return;
      const position = capturePosition();
      if (position) storage.set(positionKey, JSON.stringify(position));
    }
    function scheduleSave() {
      clearTimeout(saveTimer);
      if (maySavePosition) saveTimer = setTimeout(savePosition, 500);
    }
    function updateProgress() {
      const rect = reader.getBoundingClientRect();
      const top = rect.top + window.scrollY;
      const travel = Math.max(1, rect.height - window.innerHeight + probeOffset());
      lastProgress = clamp((window.scrollY - top + probeOffset()) / travel, 0, 1);
      const percent = Math.round(lastProgress * 100);
      progressTrack.value = percent;
      progressText.textContent = `${percent}% read`;
      const heading = nearestPassage(headings, probeOffset());
      if (heading && heading.node.id !== activeHeading) {
        (headingLinks.get(activeHeading) || []).forEach((link) => link.removeAttribute('aria-current'));
        activeHeading = heading.node.id;
        (headingLinks.get(activeHeading) || []).forEach((link) => link.setAttribute('aria-current', 'location'));
      }
      if (!preferences.autoHide || currentDialog || header.contains(document.activeElement) || window.scrollY <= 64) {
        header.classList.remove('reader-header-hidden');
        previousHeaderY = window.scrollY;
      } else if (Math.abs(window.scrollY - previousHeaderY) > 6) {
        header.classList.toggle('reader-header-hidden', window.scrollY > previousHeaderY);
        previousHeaderY = window.scrollY;
      }
    }
    window.addEventListener('scroll', () => {
      if (!currentDialog && Date.now() < userScrollIntentUntil) {
        maySavePosition = true;
        bookmarkFragment = '';
      }
      if (scrollFrame === null) scrollFrame = requestAnimationFrame(() => {
        scrollFrame = null;
        updateProgress();
        scheduleSave();
      });
    }, { passive: true });
    window.addEventListener('resize', updateProgress, { passive: true });
    for (const name of ['wheel', 'touchmove']) {
      document.addEventListener(name, () => { if (!currentDialog) userScrollIntentUntil = Date.now() + 1500; }, { passive: true });
    }
    document.addEventListener('pointerdown', (event) => {
      // A scrollbar drag is reading intent, but merely opening settings or leaving
      // the page must not replace a previously saved passage with the page top.
      if (event.target instanceof Element && !currentDialog && !header.contains(event.target) &&
          !event.target.closest('a,button,input,select,textarea,summary')) userScrollIntentUntil = Date.now() + 1500;
    }, { passive: true });
    document.addEventListener('click', (event) => {
      if (event.defaultPrevented || currentDialog || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target.closest('a[href^="#"]');
      const target = link && hashTarget(link.getAttribute('href'));
      if (target && reader.contains(target)) { maySavePosition = true; scheduleSave(); }
    });
    document.addEventListener('keydown', (event) => {
      const target = event.target;
      const editing = target instanceof Element && (target.matches('input,textarea,select') || target.isContentEditable);
      if (!editing && !currentDialog && ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) userScrollIntentUntil = Date.now() + 1500;
      if (event.key === '/' && !editing && !currentDialog && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        openDialog(search.dialog, searchButton, searchInput);
      }
    });
    document.addEventListener('focusin', () => {
      if (header.contains(document.activeElement)) header.classList.remove('reader-header-hidden');
    });
    window.addEventListener('hashchange', () => {
      bookmarkFragment = window.location.hash;
      userScrollIntentUntil = 0;
      maySavePosition = true;
      updateProgress();
      scheduleSave();
    });
    window.addEventListener('pagehide', savePosition);
    document.addEventListener('visibilitychange', () => { if (document.hidden) savePosition(); });
    window.addEventListener('storage', (event) => {
      if (event.key === null || event.key?.startsWith(bookmarkPrefix)) {
        if (event.key === null) storage.clearCache();
        else storage.forgetCached(event.key);
        if (bookmarks.dialog.open) refreshBookmarkList();
        if (event.key !== null) return;
      }
      if (event.key === null || event.key === 'theme' || event.key?.startsWith('reader:')) {
        storage.forgetCached(event.key);
        preferences = readPreferences(storage);
        applyPreferences();
        applyTheme();
        updateProgress();
      }
    });
    const syncHeaderOffset = () => root.style.setProperty('--reader-header-offset', `${header.offsetHeight + 16}px`);
    syncHeaderOffset();
    if ('ResizeObserver' in window) new ResizeObserver(syncHeaderOffset).observe(header);
    // Do not navigate on initialization: incoming fragment links and the reader's
    // deliberate choice to resume always take precedence over stored state.
    updateProgress();
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { normalizeText, createStorage, readPreferences, readPosition, findLiteralRange, makeExcerpt };
  } else if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => initialize(document), { once: true });
  } else {
    initialize(document);
  }
})();
