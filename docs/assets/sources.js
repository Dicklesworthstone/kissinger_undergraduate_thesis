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

  const canonical = 'https://dicklesworthstone.github.io/kissinger_undergraduate_thesis/';
  const scanUrl = 'https://archive.org/details/HenryAKissingerTheMeaningOfHistoryReflectionsOnSpenglerToynbeeAndKant';
  const normalized = value => String(value ?? '').replace(/\s+/gu, ' ').trim();
  const targetURL = (page, id) => canonical + page + '#' + encodeURIComponent(id);
  const catalogChanged = () => new Error('The source catalog does not match this page. Reload before exporting.');

  // Match a whole citing paragraph, keeping its section and all of its reference
  // markers together. Preparing each distinct text once avoids reindexing a
  // paragraph that cites several notes.
  function passageMatcher(phrase, prepared = new Map()) {
    if (!phrase) return null;
    const search = globalThis.ReaderSearch;
    const needle = search.prepareText(phrase);
    return text => {
      if (!prepared.has(text)) prepared.set(text, search.prepareText(text));
      return search.findLiteralRange(text, needle, prepared.get(text));
    };
  }

  const wordingNames = { repeated: 'Repeated wording', cited: 'Same wording as another cited note', unique: 'Unique wording' };
  const wordingMatches = (peers, value) => value === 'all' ||
    (value === 'repeated' && peers.length > 0) ||
    (value === 'cited' && peers.some(peer => peer.linked)) ||
    (value === 'unique' && !peers.length);

  // Only exact, complete groups from this catalog can supply related entries.
  // Older catalog versions did not publish wording metadata.
  function wordingIndex(catalog) {
    if (catalog.wordingGroups === undefined) return new Map();
    const groups = new Map();
    for (const note of catalog.notes) {
      if (typeof note.text !== 'string') throw catalogChanged();
      if (!note.text.trim()) continue;
      if (!groups.has(note.text)) groups.set(note.text, []);
      groups.get(note.text).push(note);
    }
    const expected = [...groups.values()].filter(group => group.length > 1).map(group => group.map(note => note.id));
    if (JSON.stringify(catalog.wordingGroups) !== JSON.stringify(expected)) throw catalogChanged();
    return groups;
  }

  function createPacket(catalog, selection, filters = {}, exportedAt = new Date().toISOString()) {
    if (catalog?.version !== 1 || catalog.document !== 'thesis' || !Array.isArray(catalog.notes) ||
        !Array.isArray(selection) || !selection.length) throw catalogChanged();
    const byId = new Map();
    for (const note of catalog.notes) {
      if (!note || typeof note.id !== 'string' || byId.has(note.id)) throw catalogChanged();
      byId.set(note.id, note);
    }
    const groups = wordingIndex(catalog);
    const wording = filters.wording || 'all';
    if (wording !== 'all' && !catalog.wordingGroups) throw catalogChanged();
    const matchPassage = passageMatcher(filters.passage);
    const used = new Set();
    const notes = selection.map(selected => {
      if (typeof selected !== 'string' && (!selected || typeof selected.id !== 'string' ||
          typeof selected.label !== 'string' || typeof selected.text !== 'string' ||
          !Array.isArray(selected.references) || !Array.isArray(selected.links))) throw catalogChanged();
      const id = typeof selected === 'string' ? selected : selected.id;
      const note = byId.get(id);
      if (!note || used.has(id) || typeof note.label !== 'string' || typeof note.text !== 'string' ||
          typeof note.linked !== 'boolean' || !Array.isArray(note.links) || !Array.isArray(note.references) ||
          note.links.some(link => !link || typeof link.text !== 'string' ||
            typeof link.href !== 'string' || !/^https?:\/\/[^\s]+$/u.test(link.href)) ||
          note.references.some(reference => !reference ||
            ['id', 'passageId', 'section', 'text'].some(key => typeof reference[key] !== 'string'))) throw catalogChanged();
      if (new Set(note.references.map(reference => reference.id)).size !== note.references.length ||
          note.linked !== (note.references.length > 0)) throw catalogChanged();
      used.add(id);
      const sameWording = (groups.get(note.text) || []).filter(other => other.id !== id).map(other => {
        if (typeof other.label !== 'string' || !Array.isArray(other.references) ||
            other.linked !== (other.references.length > 0)) throw catalogChanged();
        return { id: other.id, label: other.label, linked: other.linked, catalogUrl: targetURL('sources.html', other.id) };
      });
      if (!wordingMatches(sameWording, wording)) throw catalogChanged();
      const citationScan = reference => catalog.citationScans?.[reference.id];
      for (const reference of note.references) {
        const scan = citationScan(reference);
        if (scan !== undefined && (!scan || !Number.isSafeInteger(scan.page) || scan.page < 1 ||
          !Number.isSafeInteger(scan.number) || scan.number < 1 || !Number.isSafeInteger(scan.leaf) ||
          scan.leaf < 0 || scan.leaf >= 400 || scan.url !== scanUrl + '/page/n' + scan.leaf + '/mode/1up')) throw catalogChanged();
      }
      const scans = catalog.scanMatches?.[id] || [];
      if (!Array.isArray(scans) || new Set(scans.map(scan => scan?.leaf)).size !== scans.length ||
          scans.some(scan => !scan || !Number.isSafeInteger(scan.leaf) || scan.leaf < 0 || scan.leaf >= 400 ||
            typeof scan.label !== 'string' || scan.label.length > 80 ||
            typeof scan.witness !== 'string' || !scan.witness || scan.witness.length > 200 ||
            !note.text.includes(scan.witness) || scan.url !== scanUrl + '/page/n' + scan.leaf + '/mode/1up')) throw catalogChanged();
      if (typeof selected !== 'string') {
        const visible = selected.sameWording;
        if (visible !== undefined && (!Array.isArray(visible) || visible.length !== sameWording.length ||
            sameWording.some((other, index) => ['id', 'label', 'linked'].some(key => visible[index]?.[key] !== other[key])))) {
          throw catalogChanged();
        }
        const visibleScans = selected.scanMatches || [];
        if (!Array.isArray(visibleScans) || visibleScans.length !== scans.length || scans.some((scan, index) =>
          ['leaf', 'label', 'witness', 'url'].some(key => visibleScans[index]?.[key] !== scan[key]))) throw catalogChanged();
        if (note.label !== selected.label || normalized(note.text) !== normalized(selected.text) ||
            note.references.length !== selected.references.length || note.links.length !== selected.links.length ||
            note.links.some((link, index) => link.href !== selected.links[index]?.href ||
              link.text !== selected.links[index]?.text)) throw catalogChanged();
        const references = new Map(note.references.map(reference => [reference.id, reference]));
        if (selected.references.some(reference => {
          const actual = references.get(reference.id);
          return !actual || actual.passageId !== reference.passageId || actual.section !== reference.section ||
            (reference.text !== undefined && reference.text !== actual.text) ||
            ['leaf', 'page', 'number', 'url'].some(key => citationScan(actual)?.[key] !== reference.printedCitation?.[key]);
        })) throw catalogChanged();
      }
      const references = note.references.filter(reference => inSection(reference, filters.section) &&
        (!matchPassage || matchPassage(reference.text)));
      if ((filters.section || matchPassage) && !references.length) throw catalogChanged();
      return {
        id: note.id, label: note.label, linked: note.linked, text: note.text,
        url: targetURL('kissinger_thesis.html', note.id),
        catalogUrl: targetURL('sources.html', note.id),
        links: note.links.map(link => ({ href: link.href, text: link.text })),
        scanMatches: scans.map(({ leaf, label, witness, url }) => ({ leaf, label, witness, url })),
        sameWording,
        totalReferences: note.references.length,
        references: references.map(reference => ({ ...reference,
          ...(citationScan(reference) ? { printedCitation: citationScan(reference) } : {}),
          passageUrl: targetURL('kissinger_thesis.html', reference.passageId),
          referenceUrl: targetURL('kissinger_thesis.html', reference.id) })),
      };
    });
    return {
      format: 'kissinger-source-research-packet', version: 1, document: 'thesis',
      title: 'The Meaning of History — Source research packet',
      canonical: canonical + 'kissinger_thesis.html', exportedAt,
      filters: { q: filters.q || '', passage: filters.passage || '', references: filters.references || 'all',
        host: filters.host || '', section: filters.section || '', wording },
      notes,
    };
  }

  function packetMarkdown(packet) {
    const escape = value => String(value).replace(/([\\`*_{}\[\]<>#!|])/gu, '\\$1');
    const url = value => String(value).replace(/[<>\s\\]/gu, character => encodeURIComponent(character));
    const link = (text, href) => `[${escape(text)}](<${url(href)}>)`;
    const lines = ['# ' + packet.title, '', `${packet.notes.length} complete source notes.`, '',
      'Original note labels, text, and supplied links are retained. Citing passages reflect explicit references; no work, edition, or missing citation has been inferred.', ''];
    const labels = { q: 'Search', passage: 'Words in the citing passage', references: 'Reference status', host: 'Source website', section: 'Chapter or subsection' };
    for (const [key, label] of Object.entries(labels)) {
      const value = packet.filters[key];
      if (value && (key !== 'references' || value !== 'all')) lines.push(`**${label}:** ${escape(value)}`, '');
    }
    if (packet.filters.wording && packet.filters.wording !== 'all') {
      lines.push('**Note wording:** ' + escape(wordingNames[packet.filters.wording]), '');
    }
    lines.push('Exported: ' + escape(packet.exportedAt), '');
    for (const note of packet.notes) {
      lines.push(`## Source note ${escape('[^' + note.label + ']')}`, '',
        link('Read note in the thesis', note.url) + ' · ' + link('Source catalog entry', note.catalogUrl), '',
        ...note.text.split('\n').map(line => '> ' + escape(line)), '');
      if (note.links.length) {
        lines.push('### Supplied source links', '');
        for (const supplied of note.links) lines.push('- ' + link(supplied.text || supplied.href, supplied.href));
        lines.push('');
      }
      if (note.scanMatches?.length) {
        lines.push('### Matching text in the original typescript', '',
          'These words occur in this note and on the scanned page. Open the image to check the original context.', '');
        for (const scan of note.scanMatches) {
          lines.push('- ' + link(scan.label + ' · scan leaf n' + scan.leaf, scan.url) + ' · ' +
            link('Page index', targetURL('facsimile.html', 'scan-n' + scan.leaf)),
            '', '> ' + escape(scan.witness), '');
        }
      }
      if (note.sameWording?.length) {
        lines.push('### Other notes with identical wording', '',
          'Each note has its own citations. Matching wording alone cannot establish a missing reference.', '');
        for (const other of note.sameWording) {
          lines.push('- ' + link('[^' + other.label + ']', other.catalogUrl) + ' · ' + (other.linked ? 'Explicitly cited' : 'Unlinked'));
        }
        lines.push('');
      }
      if (!note.references.length) {
        lines.push('No matching in-text reference exists in the transcription. No passage association has been inferred.', '');
        continue;
      }
      const passages = new Map();
      for (const reference of note.references) {
        const key = reference.passageId;
        if (!passages.has(key)) passages.set(key, { ...reference, occurrences: [] });
        passages.get(key).occurrences.push(reference);
      }
      lines.push('### Explicit citing passages' + (packet.filters.section ? ' in the selected section' : ''), '');
      for (const reference of passages.values()) {
        lines.push(link(reference.section, reference.passageUrl), '',
          ...reference.text.split('\n').map(line => '> ' + escape(line)), '',
          'References: ' + reference.occurrences.map((item, index) =>
            link(String(index + 1), item.referenceUrl) + (item.printedCitation ?
              ' (' + link('Printed page ' + item.printedCitation.page + ', note ' + item.printedCitation.number, item.printedCitation.url) + ')' : '')).join(' · '), '');
      }
      if (note.totalReferences > note.references.length) {
        lines.push(`${note.references.length} of ${note.totalReferences} explicit references ${packet.filters.passage ? 'match the passage filters' : 'are in the selected section'}.`, '');
      }
    }
    return lines.join('\n');
  }

  const api = { sectionPaths, inSection, listSections, createPacket, packetMarkdown };
  globalThis.SourceResearch = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  const form = document.getElementById('sources-filter');
  const core = globalThis.ReaderSearch;
  if (!form || !core) return;
  const query = document.getElementById('sources-query');
  const passageQuery = document.getElementById('sources-passage');
  const references = document.getElementById('sources-references');
  const host = document.getElementById('sources-host');
  const wording = document.getElementById('sources-wording');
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
  let activeFilters = {};
  let activeCollectionOnly = false;
  let exporting = false;
  let printState = null;
  let openBeforePassageSearch = null;
  const passageIndex = new Map();
  const cards = [...document.querySelectorAll('.source-card')].map((node) => {
    const body = node.querySelector('.source-body');
    const original = body.cloneNode(true);
    original.querySelectorAll('.source-note-reference, .source-mirror').forEach(element => element.remove());
    original.querySelectorAll('br').forEach(lineBreak => lineBreak.replaceWith(' '));
    original.querySelectorAll('img').forEach(image => image.replaceWith(image.alt));
    const supplied = new Map();
    for (const link of original.querySelectorAll('a[href]')) {
      const href = link.getAttribute('href');
      if (/^https?:\/\//iu.test(href) && !supplied.has(href)) {
        supplied.set(href, { href, text: core.normalizeText(link.textContent) || href });
      }
    }
    const urls = [...body.querySelectorAll('a[href]')].map((link) => link.getAttribute('href')).join(' ');
    const text = core.normalizeText(node.dataset.sourceLabel + ' ' + body.textContent + ' ' + urls);
    const references = [...node.querySelectorAll('.source-references li')].map(item => ({
      node: item, text: item.querySelector('p').textContent, section: item.querySelector('[data-source-passage]')?.textContent || '',
      occurrences: item.querySelectorAll('[data-source-reference]').length,
    }));
    return { node, text, prepared: core.prepareText(text), linked: node.dataset.sourceLinked === 'true',
      hosts: JSON.parse(node.dataset.sourceHosts || '[]'), references,
      sameWording: [...node.querySelectorAll('.source-wording a[data-wording-linked]')].map(link => ({
        id: decodeURIComponent(link.hash.slice(1)), label: link.textContent.slice(2, -1),
        linked: link.dataset.wordingLinked === 'true',
      })),
      summary: node.querySelector('.source-references summary'), sourceText: core.normalizeText(original.textContent),
      sourceLinks: [...supplied.values()], scanMatches: JSON.parse(node.dataset.sourceScans || '[]') };
  });
  const sections = listSections(cards);
  for (const entry of [{ path: '', notes: cards.length }, ...sections]) {
    const option = document.createElement('option');
    option.value = entry.path;
    option.textContent = entry.path ? `${entry.path} (${entry.notes})` : 'All thesis sections';
    section.append(option);
  }
  const sectionNames = new Set(['', ...sections.map(entry => entry.path)]);

  const collectionAPI = globalThis.SourceCollection;
  const collection = collectionAPI?.createCollection({
    notes: cards.map(card => ({ id: card.node.id, label: card.node.dataset.sourceLabel })),
    storage: () => localStorage,
  });
  const collectionButtons = new Map();
  const collectionPanel = document.createElement('section');
  collectionPanel.id = 'sources-collection';
  collectionPanel.className = 'sources-collection';
  collectionPanel.setAttribute('aria-labelledby', 'sources-collection-title');
  collectionPanel.hidden = !collection;
  const collectionTitle = document.createElement('h2');
  collectionTitle.id = 'sources-collection-title';
  collectionTitle.textContent = 'Your source collection';
  const collectionHelp = document.createElement('p');
  collectionHelp.textContent = 'Keep sources from different searches together. Collection exports include the complete notes and all their citing passages. Your choices stay in this browser; Back up collection saves a portable file of your choices.';
  const collectionCount = document.createElement('p');
  collectionCount.id = 'sources-collection-count';
  collectionCount.setAttribute('role', 'status');
  const collectionView = document.createElement('label');
  collectionView.className = 'sources-collection-view';
  const collectionOnly = document.createElement('input');
  collectionOnly.id = 'sources-collection-only';
  collectionOnly.type = 'checkbox';
  collectionView.append(collectionOnly, ' Show saved sources only');
  const collectionActions = document.createElement('div');
  collectionActions.className = 'sources-export-actions';
  function collectionAction(id, label) {
    const button = document.createElement('button');
    button.id = id;
    button.type = 'button';
    button.textContent = label;
    collectionActions.append(button);
    return button;
  }
  const collectMatching = collectionAction('sources-collection-add-matching', 'Save matching sources');
  const collectionMarkdown = collectionAction('sources-collection-markdown', 'Export collection (Markdown)');
  const collectionJSON = collectionAction('sources-collection-json', 'Export collection (JSON)');
  const collectionBackup = collectionAction('sources-collection-backup', 'Back up collection');
  const collectionImport = collectionAction('sources-collection-import', 'Import collection');
  const collectionFile = document.createElement('input');
  collectionFile.type = 'file';
  collectionFile.accept = '.json,application/json';
  collectionFile.id = 'sources-collection-file';
  collectionFile.hidden = true;
  const collectionRetry = collectionAction('sources-collection-retry', 'Retry saving');
  const collectionKeepLocal = collectionAction('sources-collection-keep-local', 'Keep my collection changes');
  const collectionStorage = document.createElement('p');
  collectionStorage.id = 'sources-collection-storage';
  collectionStorage.setAttribute('role', 'status');
  const collectionMessage = document.createElement('p');
  collectionMessage.id = 'sources-collection-message';
  collectionMessage.setAttribute('role', 'status');
  const collectionUnavailable = document.createElement('details');
  collectionUnavailable.id = 'sources-collection-unavailable';
  const unavailableSummary = document.createElement('summary');
  const unavailableList = document.createElement('ul');
  collectionUnavailable.append(unavailableSummary, unavailableList);
  collectionPanel.append(collectionTitle, collectionHelp, collectionCount, collectionView,
    collectionActions, collectionFile, collectionStorage, collectionMessage, collectionUnavailable);
  form.before(collectionPanel);
  if (collection) {
    for (const card of cards) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'source-collection-toggle';
      button.dataset.sourceCollection = card.node.id;
      button.addEventListener('click', () => {
        try {
          collection.toggle(card.node.id);
          collectionMessage.textContent = '';
        } catch (error) {
          collectionMessage.textContent = 'Could not change this saved source. ' + (error?.message || 'Please retry.');
        }
        collectionChanged();
        // Removing the focused card from this view must not strand keyboard focus.
        if (card.node.hidden) collectionOnly.focus({ preventScroll: true });
      });
      card.node.querySelector('header').append(button);
      collectionButtons.set(card.node.id, button);
    }
  }

  function updateCollectionControls() {
    if (!collection) return;
    const info = collection.information();
    const entries = collection.entries();
    for (const card of cards) {
      const selected = collection.has(card.node.id);
      const button = collectionButtons.get(card.node.id);
      button.textContent = selected ? 'Remove from collection' : 'Save to collection';
      button.setAttribute('aria-pressed', String(selected));
      button.setAttribute('aria-label', (selected ? 'Remove source note [^' : 'Save source note [^') +
        card.node.dataset.sourceLabel + ']' + (selected ? ' from collection' : ' to collection'));
      card.node.dataset.sourceCollected = String(selected);
    }
    collectionCount.textContent = info.selected + ' saved ' + (info.selected === 1 ? 'source' : 'sources') +
      (info.unavailable ? '; ' + info.unavailable + ' unavailable in this edition.' : '.');
    const pendingSearch = core.normalizeText(query.value).slice(0, 200) !== activeFilters.q ||
      core.normalizeText(passageQuery.value).slice(0, 200) !== activeFilters.passage;
    collectMatching.textContent = pendingSearch ? 'Search and save matching sources' :
      'Save ' + matches.length + ' matching ' + (matches.length === 1 ? 'source' : 'sources');
    collectMatching.disabled = !pendingSearch && (!matches.length || matches.every(card => collection.has(card.node.id)));
    collectionMarkdown.disabled = exporting || !info.available;
    collectionJSON.disabled = exporting || !info.selected;
    collectionBackup.disabled = !info.selected;
    collectionRetry.hidden = !info.pending && !info.failure && info.readable;
    collectionKeepLocal.hidden = !info.conflicts;
    const messages = [];
    if (info.pending) messages.push(info.pending + ' collection changes are kept for this visit. Export JSON before closing this page or retry saving.');
    else if (!info.readable || info.failure) messages.push('Browser storage is unavailable. You can keep a collection for this visit and export it as JSON.');
    if (info.conflicts) messages.push('Another tab changed these sources. Retry keeps those saved choices; Keep my collection changes saves your choices instead.');
    if (info.unreadable) messages.push(info.unreadable + ' saved entries could not be read and were left untouched.');
    collectionStorage.textContent = messages.join(' ');
    collectionStorage.hidden = !messages.length;
    const unavailable = entries.filter(entry => !entry.available);
    collectionUnavailable.hidden = !unavailable.length;
    unavailableSummary.textContent = unavailable.length + ' saved sources unavailable in this edition';
    unavailableList.replaceChildren();
    for (const entry of unavailable) {
      const row = document.createElement('li');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', 'Remove unavailable source note [^' + entry.label + '] from collection');
      remove.addEventListener('click', () => {
        try { collection.remove(entry); collectionMessage.textContent = ''; }
        catch (error) { collectionMessage.textContent = 'Could not remove this saved source. ' + (error?.message || 'Please retry.'); }
        collectionChanged();
        collectionOnly.focus();
      });
      row.append('Source note [^' + entry.label + '] — retained in JSON backups. ', remove);
      unavailableList.append(row);
    }
  }

  function collectionChanged() {
    if (collectionOnly.checked) filter();
    else updateCollectionControls();
  }

  const exportPanel = document.createElement('section');
  exportPanel.className = 'sources-export-controls';
  exportPanel.setAttribute('aria-label', 'Export source research');
  const exportDescription = document.createElement('p');
  exportDescription.textContent = 'Export or print every matching source note with the complete citing passages that meet your filters.';
  const exportActions = document.createElement('div');
  exportActions.className = 'sources-export-actions';
  function action(id, label) {
    const button = document.createElement('button');
    button.id = id;
    button.type = 'button';
    button.textContent = label;
    exportActions.append(button);
    return button;
  }
  const markdownButton = action('sources-export-markdown', 'Export matching notes (Markdown)');
  const jsonButton = action('sources-export-json', 'Export matching notes (JSON)');
  const printButton = action('sources-print', 'Print matching notes');
  const exportStatus = document.createElement('p');
  exportStatus.id = 'sources-export-status';
  exportStatus.setAttribute('role', 'status');
  exportStatus.setAttribute('aria-live', 'polite');
  exportPanel.append(exportDescription, exportActions, exportStatus);
  status.after(exportPanel);
  const printSummary = document.createElement('p');
  printSummary.className = 'sources-print-summary';
  exportPanel.after(printSummary);

  function updateExportControls() {
    markdownButton.disabled = jsonButton.disabled = exporting || !matches.length;
    printButton.disabled = !matches.length;
    updateCollectionControls();
  }

  function snapshot(card) {
    const fragment = href => decodeURIComponent(href.slice(href.indexOf('#') + 1));
    return {
      id: card.node.id, label: card.node.dataset.sourceLabel, text: card.sourceText,
      links: card.sourceLinks.map(link => ({ ...link })),
      scanMatches: card.scanMatches.map(scan => ({ ...scan })),
      sameWording: card.sameWording,
      references: card.references.flatMap(reference => {
        const passageId = fragment(reference.node.querySelector('[data-source-passage]').getAttribute('href'));
        return [...reference.node.querySelectorAll('[data-source-reference]')].map(link => {
          const scan = link.nextElementSibling;
          const record = { id: fragment(link.getAttribute('href')), passageId, section: reference.section, text: reference.text };
          if (scan?.hasAttribute('data-printed-note')) {
            record.printedCitation = { page: Number(scan.dataset.printedPage), number: Number(scan.dataset.printedNote),
              leaf: Number(scan.dataset.scanLeaf), url: scan.getAttribute('href') };
          }
          return record;
        });
      }),
    };
  }

  let catalogPromise;
  function loadCatalog() {
    if (!catalogPromise) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      catalogPromise = fetch('sources.json', { cache: 'no-cache', signal: controller.signal })
        .then(response => {
          if (!response.ok) throw new Error('Could not load complete source text. Retry when the edition is available.');
          return response.json();
        }).catch(error => {
          catalogPromise = null;
          throw error;
        }).finally(() => clearTimeout(timeout));
    }
    return catalogPromise;
  }

  async function exportPacket(markdown) {
    if (exporting || !matches.length) return;
    const selected = matches.map(snapshot);
    const filters = { ...activeFilters };
    exporting = true;
    updateExportControls();
    exportStatus.textContent = 'Preparing every matching note and its complete citing passages…';
    try {
      const packet = createPacket(await loadCatalog(), selected, filters);
      const contents = markdown ? packetMarkdown(packet) : JSON.stringify(packet, null, 2) + '\n';
      const blob = new Blob([contents], { type: markdown ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'kissinger-source-research.' + (markdown ? 'md' : 'json');
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      exportStatus.textContent = `Exported all ${packet.notes.length} matching source notes` +
        (filters.passage ? ' with matching citing passages.' :
          filters.section ? ` with citing passages in ${filters.section}.` : ' with all explicit citing passages.');
    } catch (error) {
      // A changed catalog must not silently mix complete text from one edition
      // with the excerpts and destinations visible in another.
      catalogPromise = null;
      exportStatus.textContent = error?.name === 'AbortError'
        ? 'Loading complete source text timed out. Retry when the edition is available.'
        : 'Export failed. ' + (error?.message || 'Please retry.');
    } finally {
      exporting = false;
      updateExportControls();
    }
  }
  markdownButton.addEventListener('click', () => exportPacket(true));
  jsonButton.addEventListener('click', () => exportPacket(false));

  async function exportCollection(markdown) {
    if (!collection || exporting || !collection.entries().length) return;
    exporting = true;
    updateExportControls();
    collectionMessage.textContent = 'Preparing your saved sources and all their citing passages…';
    try {
      const backup = collection.exportBackup();
      const ids = new Set(collection.ids());
      const selected = cards.filter(card => ids.has(card.node.id)).map(snapshot);
      if (markdown && !selected.length) throw new Error('No saved sources are available in this edition. Export JSON to retain their identities.');
      let packet;
      if (selected.length) {
        // Collection research is independent of the current search and chapter.
        packet = createPacket(await loadCatalog(), selected);
        packet.title = 'The Meaning of History — My source collection';
        packet.collection = backup;
      }
      const unavailable = backup.notes.length - selected.length;
      let contents = markdown ? packetMarkdown(packet) : JSON.stringify(packet || backup, null, 2) + '\n';
      if (!markdown && new TextEncoder().encode(contents).length > collectionAPI.MAX_FILE_SIZE) {
        throw new Error('The complete research packet is too large to import. Use Back up collection for a portable file of your choices, or export Markdown for the full evidence.');
      }
      if (markdown && unavailable) {
        contents += '\n\n## Saved sources unavailable in this edition\n\n' +
          'These identities are preserved in the JSON collection backup; no current note text has been substituted.\n\n' +
          backup.notes.filter(note => !ids.has(note.id))
            .map(note => '- Source note ' + JSON.stringify(note.label).replace(/([\\`*_{}\[\]<>#!|])/gu, '\\$1')).join('\n') + '\n';
      }
      const url = URL.createObjectURL(new Blob([contents], {
        type: markdown ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8',
      }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'kissinger-source-collection.' + (markdown ? 'md' : 'json');
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      collectionMessage.textContent = 'Exported ' + selected.length + ' complete saved sources with all explicit citing passages.' +
        (unavailable ? ' ' + unavailable + ' unavailable identities are retained in the collection backup.' : '');
    } catch (error) {
      catalogPromise = null;
      collectionMessage.textContent = 'Collection export failed. ' + (error?.name === 'AbortError'
        ? 'Loading complete source text timed out; retry when the edition is available.'
        : error?.message || 'Please retry.');
    } finally {
      exporting = false;
      updateExportControls();
    }
  }
  collectionMarkdown.addEventListener('click', () => exportCollection(true));
  collectionJSON.addEventListener('click', () => exportCollection(false));
  collectionBackup.addEventListener('click', () => {
    try {
      const contents = collectionAPI.serializeBackup(collection.exportBackup());
      const url = URL.createObjectURL(new Blob([contents], { type: 'application/json;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url; link.download = 'kissinger-source-collection-backup.json';
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      collectionMessage.textContent = 'Backed up all saved source identities, including sources unavailable in this edition. Import this file to restore your choices.';
    } catch (error) {
      collectionMessage.textContent = 'Collection backup failed. ' + (error?.message || 'Please retry.');
    }
  });
  collectMatching.addEventListener('click', () => {
    if (!collection) return;
    commitFilters();
    try {
      collection.add(matches.map(card => card.node.id));
      collectionMessage.textContent = matches.length ? 'Saved ' + matches.length + ' matching sources to your collection.' :
        'No sources match these filters. Your collection is unchanged.';
    } catch (error) {
      collectionMessage.textContent = 'Could not add these sources to your collection. ' + (error?.message || 'Please retry.');
    }
    collectionChanged();
  });
  for (const field of [query, passageQuery]) field.addEventListener('input', updateCollectionControls);
  collectionImport.addEventListener('click', () => collectionFile.click());
  collectionFile.addEventListener('change', async () => {
    const file = collectionFile.files?.[0];
    collectionFile.value = '';
    if (!file || !collection) return;
    collectionImport.disabled = true;
    try {
      if (file.size > collectionAPI.MAX_FILE_SIZE) throw new Error('This collection file is too large.');
      const result = collection.importBackup(await file.text());
      collectionMessage.textContent = 'Imported ' + result.imported + ' saved sources; ' +
        result.kept + ' existing choices kept.' +
        (result.unavailableImported ? ' Unavailable sources remain in your JSON backup.' : '');
      collectionChanged();
    } catch (error) {
      collectionMessage.textContent = 'Collection import failed. ' + (error?.message || 'Choose a collection JSON file.');
    } finally { collectionImport.disabled = false; }
  });
  collectionRetry.addEventListener('click', () => {
    collection.retry();
    collectionMessage.textContent = '';
    collectionChanged();
  });
  collectionKeepLocal.addEventListener('click', () => {
    collection.retry({ keepLocal: true });
    collectionMessage.textContent = '';
    collectionChanged();
  });
  collectionOnly.addEventListener('change', () => filter(true));
  window.addEventListener('storage', event => {
    if (collection && (event.key === null || event.key.startsWith(collectionAPI.PREFIX))) {
      collection.refresh();
      collectionChanged();
    }
  });

  function preparePrint() {
    if (printState) return;
    const details = [...document.querySelectorAll('.source-references, .source-scans, .source-wording')];
    printState = new Map(details.map(detail => [detail, detail.open]));
    const matching = new Set(matches);
    for (const card of cards) {
      card.node.hidden = !matching.has(card);
      if (matching.has(card)) {
        for (const detail of card.node.querySelectorAll('.source-references, .source-scans, .source-wording')) detail.open = true;
      }
    }
    printSummary.textContent = `${matches.length} matching source notes.` +
      (activeFilters.section ? ' Cited in: ' + activeFilters.section + '.' : '') +
      (activeFilters.q ? ' Search: ' + activeFilters.q + '.' : '') +
      (activeFilters.passage ? ' Words in the citing passage: ' + activeFilters.passage + '.' : '') +
      (activeFilters.host ? ' Source website: ' + activeFilters.host + '.' : '') +
      (activeFilters.wording !== 'all' ? ' Note wording: ' + wordingNames[activeFilters.wording] + '.' : '') +
      (activeFilters.references !== 'all' ? ' Reference status: ' + activeFilters.references + '.' : '');
  }
  function restorePrint() {
    if (!printState) return;
    for (const [detail, open] of printState) detail.open = open;
    printState = null;
    render();
  }
  window.addEventListener('beforeprint', preparePrint);
  window.addEventListener('afterprint', restorePrint);
  printButton.addEventListener('click', () => {
    preparePrint();
    try { window.print(); }
    catch (_) { restorePrint(); exportStatus.textContent = 'Printing is unavailable. Export Markdown or JSON instead.'; }
  });

  function stateURL() {
    const url = new URL(location.href);
    const text = core.normalizeText(query.value).slice(0, 200);
    if (text) url.searchParams.set('q', text); else url.searchParams.delete('q');
    const phrase = core.normalizeText(passageQuery.value).slice(0, 200);
    if (phrase) url.searchParams.set('passage', phrase); else url.searchParams.delete('passage');
    if (references.value !== 'all') url.searchParams.set('references', references.value); else url.searchParams.delete('references');
    if (host.value) url.searchParams.set('host', host.value); else url.searchParams.delete('host');
    if (wording.value !== 'all') url.searchParams.set('wording', wording.value); else url.searchParams.delete('wording');
    if (section.value) url.searchParams.set('section', section.value); else url.searchParams.delete('section');
    if (collection && collectionOnly.checked) url.searchParams.set('collection', '1'); else url.searchParams.delete('collection');
    return url;
  }

  function render() {
    const visible = new Set(printState ? matches : matches.slice(0, shown));
    for (const card of cards) card.node.hidden = !visible.has(card);
    more.hidden = shown >= matches.length;
    empty.hidden = matches.length !== 0;
    more.textContent = `Show ${Math.min(batch, Math.max(0, matches.length - shown))} more notes`;
    status.textContent = `${matches.length} ${matches.length === 1 ? 'source note' : 'source notes'} match. Showing ${Math.min(shown, matches.length)} of ${matches.length}.` +
      (section.value ? ` Citing passages are limited to ${section.value}.` : '');
    updateExportControls();
  }

  function commitFilters() {
    const entered = {
      q: core.normalizeText(query.value).slice(0, 200),
      passage: core.normalizeText(passageQuery.value).slice(0, 200),
      references: references.value, wording: wording.value, host: host.value, section: section.value,
    };
    if (Object.keys(entered).some(key => entered[key] !== activeFilters[key]) ||
        activeCollectionOnly !== Boolean(collection && collectionOnly.checked)) filter(true);
  }

  function filter(writeHistory = false) {
    const text = core.normalizeText(query.value).slice(0, 200);
    const needle = core.prepareText(text);
    const phrase = core.normalizeText(passageQuery.value).slice(0, 200);
    const matchPassage = passageMatcher(phrase, passageIndex);
    activeFilters = { q: text, passage: phrase, references: references.value, wording: wording.value, host: host.value, section: section.value };
    activeCollectionOnly = Boolean(collection && collectionOnly.checked);
    if (matchPassage && !openBeforePassageSearch) {
      openBeforePassageSearch = new Set(cards.filter(card => card.summary?.parentElement.open));
    } else if (!matchPassage && openBeforePassageSearch) {
      for (const card of cards) {
        if (card.summary) card.summary.parentElement.open = openBeforePassageSearch.has(card);
      }
      openBeforePassageSearch = null;
    }
    matches = cards.filter(card => {
      if (collection && collectionOnly.checked && !collection.has(card.node.id)) return false;
      if ((references.value !== 'all' && card.linked !== (references.value === 'linked')) ||
          !wordingMatches(card.sameWording, wording.value) ||
          (host.value && !card.hosts.includes(host.value)) ||
          (text && !core.findLiteralRange(card.text, needle, card.prepared))) return false;
      let passages = 0;
      let occurrences = 0;
      for (const reference of card.references) {
        const inChapter = inSection(reference, section.value);
        const range = inChapter && matchPassage && matchPassage(reference.text);
        reference.node.hidden = !inChapter || Boolean(matchPassage && !range);
        if (reference.node.hidden) continue;
        passages++;
        occurrences += reference.occurrences;
        const paragraph = reference.node.querySelector('p');
        if (range) {
          const mark = document.createElement('mark');
          mark.textContent = reference.text.slice(range.start, range.end);
          paragraph.replaceChildren(reference.text.slice(0, range.start), mark, reference.text.slice(range.end));
        } else if (paragraph.firstElementChild) paragraph.textContent = reference.text;
      }
      if (card.summary) card.summary.textContent = `${passages} citing ${passages === 1 ? 'passage' : 'passages'}` +
        (occurrences > passages ? ` · ${occurrences} references` : '') +
        (phrase ? ' matching the phrase' : '') + (section.value ? ' in this section' : '');
      if (matchPassage && passages) card.summary.parentElement.open = true;
      return passages > 0 || (!matchPassage && !section.value);
    });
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
      passageQuery.value = '';
      references.value = 'all';
      wording.value = 'all';
      host.value = '';
      section.value = '';
      collectionOnly.checked = false;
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
    passageQuery.value = core.normalizeText(url.searchParams.get('passage')).slice(0, 200);
    const selected = url.searchParams.get('references');
    references.value = ['linked', 'unlinked'].includes(selected) ? selected : 'all';
    const sharing = url.searchParams.get('wording');
    wording.value = Object.hasOwn(wordingNames, sharing) ? sharing : 'all';
    const website = url.searchParams.get('host') || '';
    host.value = [...host.options].some((option) => option.value === website) ? website : '';
    const selectedSection = url.searchParams.get('section') || '';
    section.value = sectionNames.has(selectedSection) ? selectedSection : '';
    collectionOnly.checked = Boolean(collection && url.searchParams.get('collection') === '1');
    filter();
    revealHash();
  }

  form.addEventListener('submit', (event) => { event.preventDefault(); filter(true); });
  for (const control of [references, wording, host, section]) control.addEventListener('change', () => filter(true));
  document.getElementById('sources-clear').addEventListener('click', () => {
    query.value = ''; passageQuery.value = ''; references.value = 'all'; wording.value = 'all'; host.value = ''; section.value = ''; collectionOnly.checked = false; filter(true); query.focus();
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
