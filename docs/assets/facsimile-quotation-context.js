/* Public reader context only: no notebook storage, names, or personal notes. */
const blockSelector = 'h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,td,th,dt,dd,figcaption';
const excluded = 'script,style,.footnote-ref,.footnote-backref,.heading-permalink,.related-reading,.outline-map-link,[data-reader-exclude]';
const normalized = text => text.replace(/\s+/gu, ' ').trim();

export function validAnchor(value) {
  if (typeof value !== 'string' || !value || value.length > 256 || /[\s\u0000-\u001f\u007f]/u.test(value)) return false;
  try { encodeURIComponent(value); return true; } catch { return false; }
}

export function readingParameters(value) {
  const source = new URL(value).searchParams;
  const result = new URLSearchParams();
  const query = normalized(source.get('q') || '').slice(0, 200);
  if (query) result.set('q', query);
  for (const [key, choices] of [['mode', ['phrase', 'all', 'any']], ['scope', ['all', 'text', 'notes', 'variants']]]) {
    if (choices.includes(source.get(key))) result.set(key, source.get(key));
  }
  if (source.get('route') === 'honors') {
    result.set('route', 'honors');
    if (validAnchor(source.get('step'))) result.set('step', source.get('step'));
  }
  return result;
}

export function readerReturnURL(value, anchor, selector = '') {
  if (!validAnchor(anchor)) return null;
  const result = new URL('kissinger_thesis.html', value);
  result.search = readingParameters(value).toString();
  if (selector && parseSelector(selector)) result.searchParams.set('quote', selector);
  result.hash = encodeURIComponent(anchor);
  return result.href;
}

function checksum(text) {
  let value = 0xcbf29ce484222325n;
  for (let index = 0; index < text.length; index++) {
    value = BigInt.asUintN(64, (value ^ BigInt(text.charCodeAt(index))) * 0x100000001b3n);
  }
  return value.toString(36);
}

export function parseSelector(value) {
  if (typeof value !== 'string' || value.length > 6500) return null;
  const [version, signature, ...ranges] = value.split('.');
  if (version !== 'v1' || !/^[a-z0-9]{1,13}$/u.test(signature) || !ranges.length || ranges.length > 256) return null;
  let characters = 0;
  const parts = [];
  for (const [index, range] of ranges.entries()) {
    const match = /^(?:([a-z0-9]{1,13})-)?([a-z0-9]{1,5})-([a-z0-9]{1,3})$/u.exec(range);
    if (!match || Boolean(match[1]) !== Boolean(index)) return null;
    const start = parseInt(match[2], 36), length = parseInt(match[3], 36);
    characters += length;
    if (!length || start > 10000000 || characters > 20000) return null;
    if (start.toString(36) !== match[2] || length.toString(36) !== match[3]) return null;
    parts.push({ key: match[1], start, length });
  }
  return { signature, parts };
}

// The public v1 protocol uses raw DOM text, including its original whitespace.
// The comparison catalog deliberately flattens notes, so it cannot decode this
// selector. Keep this decoder interoperable with reader.js's sharedSelector.
export function decodeQuotation(selector, firstId, blocks) {
  const parsed = parseSelector(selector);
  if (!parsed || !validAnchor(firstId)) return null;
  const keys = new Map();
  for (const id of blocks.keys()) {
    const key = checksum(id);
    keys.set(key, keys.has(key) ? null : id);
  }
  const ends = new Map(), parts = [];
  for (const range of parsed.parts) {
    const anchor = range.key ? keys.get(range.key) : firstId;
    const text = blocks.get(anchor)?.text;
    const end = range.start + range.length;
    if (!validAnchor(anchor) || typeof text !== 'string' || end > text.length || range.start < (ends.get(anchor) || 0)) return null;
    parts.push({ anchor, start: range.start, exact: text.slice(range.start, end),
      prefix: text.slice(Math.max(0, range.start - 32), range.start), suffix: text.slice(end, end + 32) });
    ends.set(anchor, end);
  }
  if (!parts.some(part => part.exact.trim()) || checksum(JSON.stringify(parts.map(part =>
    [part.anchor, part.start, part.exact, part.prefix, part.suffix]))) !== parsed.signature) return null;
  return parts;
}

export function readerSnapshot(document) {
  const reader = document.getElementById('reader');
  if (!reader || document.body?.dataset.documentId !== 'thesis') throw new Error('The local thesis could not be identified.');
  const blocks = new Map(), ordered = [];
  const walker = document.createTreeWalker(reader, 4);
  let text;
  while ((text = walker.nextNode())) {
    const parent = text.parentElement;
    if (!parent || parent.closest(excluded)) continue;
    const node = parent.closest(blockSelector);
    if (!node?.id || !reader.contains(node)) continue;
    if (!blocks.has(node.id)) blocks.set(node.id, { node, text: '', chunks: [] });
    const block = blocks.get(node.id);
    const chunk = { node: text, block, start: block.text.length, end: block.text.length + text.nodeValue.length };
    block.text += text.nodeValue;
    block.chunks.push(chunk);
    ordered.push(chunk);
  }
  const noteTexts = new Map();
  for (const block of blocks.values()) {
    const linked = block.node.closest('.footnote-item[data-source-note]');
    const unlinked = !linked && block.node.closest('.unlinked-notes dd');
    const owner = linked || unlinked;
    const target = linked?.querySelector('.source-note-meta[id]') || unlinked?.previousElementSibling;
    const label = linked?.getAttribute('data-source-note') ??
      (target?.tagName === 'DT' ? target.getAttribute('data-source-note') : null);
    if (!owner || typeof label !== 'string' || target?.id !== 'source-note-' + encodeURIComponent(label)) continue;
    if (!noteTexts.has(target.id)) noteTexts.set(target.id, []);
    noteTexts.get(target.id).push(block.text);
    block.noteId = target.id;
  }
  return { reader, blocks, ordered, notes: new Map([...noteTexts].map(([id, parts]) => [id, normalized(parts.join(' '))])) };
}

function inOrder(parts, snapshot) {
  const segments = parts.flatMap(part => snapshot.blocks.get(part.anchor).chunks
    .filter(chunk => chunk.end > part.start && chunk.start < part.start + part.exact.length)
    .map(chunk => ({ chunk, start: Math.max(chunk.start, part.start), end: Math.min(chunk.end, part.start + part.exact.length) })));
  function follows(chunks) {
    const rank = new Map(chunks.map((chunk, index) => [chunk, index]));
    return segments.every((segment, index) => {
      const previous = segments[index - 1];
      return rank.has(segment.chunk) && (!previous || (previous.chunk === segment.chunk
        ? previous.end <= segment.start : rank.get(previous.chunk) < rank.get(segment.chunk)));
    });
  }
  if (follows(snapshot.ordered)) return true;
  // Retain public links made before the Toynbee/Kant variants moved to their
  // appendix, matching the reader's documented legacy transcription order.
  const appendix = snapshot.reader.querySelector('.transcription-variants');
  const continuation = snapshot.blocks.get('p-7154addc987c');
  if (!appendix || !continuation || !appendix.contains(snapshot.blocks.get('p-01c59149a918')?.node)) return false;
  const moved = [], retained = [];
  for (const chunk of snapshot.ordered) {
    if (!appendix.contains(chunk.node)) retained.push(chunk);
    else if (chunk.block.node.id !== appendix.getAttribute('aria-labelledby')) moved.push(chunk);
  }
  const pivot = retained.indexOf(continuation.chunks[0]);
  return pivot >= 0 && follows([...retained.slice(0, pivot), ...moved, ...retained.slice(pivot)]);
}

export function verifyQuotation(selector, anchor, snapshot, catalog) {
  const parts = decodeQuotation(selector, anchor, snapshot.blocks);
  if (!parts || !inOrder(parts, snapshot)) return null;
  const sources = new Set();
  for (const part of parts) {
    const block = snapshot.blocks.get(part.anchor);
    if (Object.hasOwn(catalog.passages, part.anchor)) {
      if (normalized(block.text) !== normalized(catalog.passages[part.anchor].text)) return null;
      sources.add(part.anchor);
    }
    if (block.noteId && Object.hasOwn(catalog.notes, block.noteId)) {
      if (snapshot.notes.get(block.noteId) !== normalized(catalog.notes[block.noteId].text)) return null;
      sources.add(block.noteId);
    }
  }
  return { parts, sources, text: parts.map((part, index) =>
    (index && parts[index - 1].anchor !== part.anchor ? '\n\n' : '') + part.exact).join('') };
}

export function mountQuotationContext(document, catalog) {
  const view = document.defaultView;
  const panel = document.getElementById('comparison-context');
  const status = document.getElementById('comparison-context-status');
  const text = document.getElementById('comparison-context-text');
  const evidence = document.getElementById('comparison-context-evidence');
  const back = document.getElementById('comparison-return');
  const retry = document.getElementById('comparison-context-retry');
  let current, generation = 0, snapshot, pending, editionChanged = false;
  const cancel = () => { generation++; pending?.abort(); pending = null; };
  function returnLink(url, anchor, selector = '') {
    const href = readerReturnURL(url, anchor, selector);
    back.hidden = !href;
    if (href) back.href = href;
    else back.removeAttribute('href');
    back.textContent = selector ? 'Return to this exact quotation' : 'Return to this passage or source note';
  }
  async function update(state) {
    cancel();
    current = state;
    const version = generation;
    const url = new URL(state.url);
    const selector = url.searchParams.get('quote');
    const quoted = selector !== null;
    const requested = url.searchParams.get('anchor');
    const firstId = requested || state.passage;
    panel.hidden = !state.passage && !quoted && !requested;
    panel.dataset.contextState = 'passage';
    text.hidden = evidence.hidden = retry.hidden = true;
    text.textContent = evidence.textContent = status.textContent = '';
    returnLink(state.url, state.passage);
    if (panel.hidden) return;
    if (editionChanged) {
      panel.dataset.contextState = 'changed';
      status.textContent = 'The saved edition changed. Reload this comparison before verifying the quotation against the new text.';
      retry.hidden = false;
      retry.textContent = 'Reload comparison';
      return;
    }
    if (!quoted && (!requested || requested === state.passage)) return;
    if (!validAnchor(firstId) || (quoted && !parseSelector(selector))) {
      panel.dataset.contextState = 'invalid';
      status.textContent = 'The quotation link is invalid. The current scan page and its checked passages remain available below.';
      return;
    }
    panel.dataset.contextState = 'loading';
    status.textContent = 'Checking the selection against the local thesis transcription…';
    let timer;
    try {
      if (!snapshot) {
        const controller = new AbortController();
        pending = controller;
        timer = view.setTimeout(() => controller.abort(), 10000);
        const sourceURL = new URL('kissinger_thesis.html', state.url);
        const response = await view.fetch(sourceURL.href, { signal: controller.signal, credentials: 'omit' });
        if (!response.ok || (response.url && response.url !== sourceURL.href)) throw new Error('Thesis request failed.');
        const html = await response.text();
        if (version !== generation) return;
        const parsed = new view.DOMParser().parseFromString(html, 'text/html');
        snapshot = readerSnapshot(parsed);
      }
      if (version !== generation) return;
      const block = snapshot.blocks.get(firstId);
      const quote = quoted && verifyQuotation(selector, firstId, snapshot, catalog);
      if (quoted && !quote || !quoted && !block) {
        panel.dataset.contextState = 'unverified';
        status.textContent = 'The saved selection could not be verified against this edition. No quotation has been substituted. The current page’s evidence remains below.';
        return;
      }
      if (!quoted) {
        if (firstId !== state.passage && block.noteId !== state.passage) {
          panel.dataset.contextState = 'unrelated';
          status.textContent = 'That reading location is not the passage or source note selected on this page.';
          return;
        }
        returnLink(state.url, firstId);
        status.textContent = '';
        panel.dataset.contextState = 'passage';
        return;
      }
      returnLink(state.url, firstId, selector);
      text.textContent = quote.text;
      text.hidden = false;
      const page = catalog.pages[state.leaf];
      const related = [...(page?.passages || []), ...(page?.notes || [])].some(match => quote.sources.has(match.id));
      const targetRelated = !state.passage || quote.sources.has(state.passage);
      panel.dataset.contextState = related && targetRelated ? 'verified' : 'unrelated';
      status.textContent = related && targetRelated
        ? 'The exact quotation is verified against the thesis transcription.'
        : 'The quotation matches the transcription, but it has no verified relationship to the selected passage or scan leaf.';
      evidence.hidden = false;
      evidence.textContent = 'This quotation is reading context. A paragraph or source note can span pages; the page’s matching words and printed note positions below do not establish the position of every selected word.';
    } catch {
      if (version !== generation) return;
      panel.dataset.contextState = 'unavailable';
      status.textContent = 'The local thesis could not be loaded to verify this selection. Retry when it is available; the current scan page’s checked text remains below.';
      retry.hidden = false;
      retry.textContent = 'Retry selection verification';
    } finally {
      view.clearTimeout(timer);
      if (version === generation) pending = null;
    }
  }
  retry.addEventListener('click', () => editionChanged ? view.location.reload() : update(current));
  const invalidate = () => {
    cancel(); snapshot = null; editionChanged = true;
    if (current) update(current);
  };
  view.addEventListener('offline-edition-change', invalidate);
  const serviceWorker = view.navigator.serviceWorker;
  let previousController = serviceWorker?.controller;
  serviceWorker?.addEventListener('controllerchange', () => {
    // First installation claims an already-open page without changing its
    // edition. Only replacement of an existing controller invalidates it.
    if (previousController && previousController !== serviceWorker.controller) invalidate();
    previousController = serviceWorker.controller;
  });
  return { update, invalidate };
}
