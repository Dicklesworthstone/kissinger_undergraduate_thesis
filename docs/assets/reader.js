/* Progressive tools for the static readers. The document remains usable without this file. */
(() => {
  'use strict';

  const { normalizeText, prepareText, findLiteralRange, makeExcerpt,
    normalizeMode, prepareQuery, findQueryRanges, makeExcerptParts } = globalThis.ReaderSearch;
  const clamp = (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value));

  function createStorage(getStorage) {
    const memory = new Map();
    const failedBases = new Map();
    function readStored(key) {
      try { return { value: getStorage().getItem(key) }; } catch (_) { return null; }
    }
    return {
      get(key) {
        if (memory.has(key)) return memory.get(key);
        try { return getStorage().getItem(key); } catch (_) { return null; }
      },
      set(key, value) {
        try {
          getStorage().setItem(key, String(value));
          memory.delete(key);
          failedBases.delete(key);
          return true;
        } catch (_) {
          // Remember the durable value on which this session-only save was based.
          failedBases.set(key, readStored(key));
          memory.set(key, String(value));
          return false;
        }
      },
      remove(key) {
        try {
          getStorage().removeItem(key);
          memory.delete(key);
          failedBases.delete(key);
          return true;
        } catch (_) {
          failedBases.set(key, readStored(key));
          memory.set(key, null);
          return false;
        }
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
      hasPending(key) { return memory.has(key); },
      changedWhilePending(key) {
        if (!memory.has(key)) return null;
        const stored = readStored(key);
        if (!stored || stored.value === memory.get(key)) return null;
        const base = failedBases.get(key);
        // If reads were denied too, an existing durable value must be reviewed
        // before a session-only note can replace it once storage becomes usable.
        return (base ? stored.value !== base.value :
          stored.value !== null && stored.value !== memory.get(key)) ? stored : null;
      },
      useStored(key) {
        // Only an explicit reader choice can abandon a pending session-only value.
        // An unavailable backing store must never erase the pending contribution.
        if (!readStored(key)) return false;
        memory.delete(key);
        failedBases.delete(key);
        return true;
      },
      // Only failed writes live in memory. External storage events must not discard them.
      clearCache() {},
      forgetCached() {}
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

  const notebookFormat = 'kissinger-reading-notebook';
  const bookmarkFormat = 'kissinger-passage';
  const bookmarkPrefix = 'reader:bookmark:';
  const notebookMaxBytes = 5 * 1024 * 1024;
  const notebookMaxEntries = 10000;
  const notebookDocuments = {
    thesis: { label: 'The thesis', path: 'kissinger_thesis.html' },
    outline: { label: 'Mindmap outline', path: 'henry_a_kissinger_the_meaning_of_history_reflections_on_spengler_toynbee_and_kant_0aa02530_pdf_mindmap_outline.html' },
    summary: { label: 'Summary & questions', path: 'henry_a_kissinger_the_meaning_of_history_reflections_on_spengler_toynbee_and_kant_0aa02530_pdf_summary.html' }
  };

  function encodableAnchor(anchor) {
    // JSON permits lone UTF-16 surrogates, but passage URLs do not. Reject them
    // before importing anything; encodeURIComponent would otherwise break the list.
    for (const character of anchor) {
      const code = character.codePointAt(0);
      if (code >= 0xd800 && code <= 0xdfff) return false;
    }
    return true;
  }

  const quoteMaxCharacters = 20000;
  const quoteMaxParts = 256;
  const quoteContextLength = 32;

  function validAnchor(value) {
    return typeof value === 'string' && value.length > 0 && value.length <= 256 &&
      !/[\s\u0000-\u001f\u007f]/u.test(value) && encodableAnchor(value);
  }

  function quoteText(quote) {
    return quote.parts.map((part, index) =>
      (index && quote.parts[index - 1].anchor !== part.anchor ? '\n\n' : '') + part.exact).join('');
  }

  function validQuote(quote, anchor) {
    if (!quote || typeof quote.id !== 'string' || !/^[a-z0-9-]{12,80}$/iu.test(quote.id) ||
        !Array.isArray(quote.parts) || !quote.parts.length || quote.parts.length > quoteMaxParts ||
        quote.parts[0]?.anchor !== anchor) return false;
    let characters = 0;
    const ends = new Map();
    for (const part of quote.parts) {
      if (!part || !validAnchor(part.anchor) || !Number.isSafeInteger(part.start) || part.start < 0 ||
          part.start > 10000000 || typeof part.exact !== 'string' || !part.exact.length ||
          typeof part.prefix !== 'string' || part.prefix.length > quoteContextLength ||
          typeof part.suffix !== 'string' || part.suffix.length > quoteContextLength ||
          (ends.has(part.anchor) && part.start < ends.get(part.anchor))) return false;
      ends.set(part.anchor, part.start + part.exact.length);
      characters += part.exact.length;
      if (characters > quoteMaxCharacters) return false;
    }
    return !!quoteText(quote).trim();
  }

  function validBookmark(value) {
    return value && Object.hasOwn(notebookDocuments, value.documentId) && validAnchor(value.anchor) &&
      ['name', 'note', 'section', 'excerpt'].every(key => typeof value[key] === 'string') &&
      value.name.length <= 120 && value.note.length <= 10000 &&
      value.section.length <= 500 && value.excerpt.length <= 1000 &&
      Number.isSafeInteger(value.updatedAt) && value.updatedAt >= 0 &&
      (value.quote === undefined || validQuote(value.quote, value.anchor));
  }

  function bookmarkKey(record) {
    return record.quote
      ? bookmarkPrefix + 'quote:' + record.documentId + ':' + record.quote.id
      : bookmarkPrefix + record.documentId + ':' + record.anchor;
  }

  function bookmarkFields(value) {
    // Imported URLs, HTML, storage keys, and arbitrary object properties never survive.
    const { documentId, anchor, name, note, section, excerpt, updatedAt } = value;
    const record = { documentId, anchor, name, note, section, excerpt, updatedAt };
    if (value.quote) record.quote = {
      id: value.quote.id,
      parts: value.quote.parts.map(({ anchor, start, exact, prefix, suffix }) =>
        ({ anchor, start, exact, prefix, suffix }))
    };
    return record;
  }

  function readBookmark(raw, documentId, anchor, quoteId) {
    if (raw === null) return null;
    try {
      const value = JSON.parse(raw);
      const versionMatches = value?.version === 1 && value.quote === undefined ||
        value?.version === 2 && value.quote !== undefined;
      if (value?.format === bookmarkFormat && versionMatches && validBookmark(value) &&
          value.documentId === documentId && (anchor === undefined || value.anchor === anchor) &&
          (value.quote?.id || undefined) === quoteId) return bookmarkFields(value);
    } catch (_) { /* Existing passage bookmarks are plain names, including the empty string. */ }
    // A damaged quotation must never become a bookmark on a different passage.
    if (quoteId !== undefined) return null;
    return { documentId, anchor, name: String(raw), note: '', section: '', excerpt: '', updatedAt: 0 };
  }

  function storedBookmark(storage, record) {
    return readBookmark(storage.get(bookmarkKey(record)), record.documentId, record.quote ? undefined : record.anchor, record.quote?.id);
  }

  // Resolve only at the saved positions. Matching text somewhere else is never
  // evidence that a quotation should be moved to that passage.
  function resolveQuoteParts(quote, lookup) {
    if (!validQuote(quote, quote?.parts?.[0]?.anchor)) return null;
    const resolved = [];
    for (const part of quote.parts) {
      const block = lookup(part.anchor);
      if (!block || typeof block.text !== 'string') return null;
      const end = part.start + part.exact.length;
      if (block.text.slice(part.start, end) !== part.exact ||
          block.text.slice(Math.max(0, part.start - quoteContextLength), part.start) !== part.prefix ||
          block.text.slice(end, end + quoteContextLength) !== part.suffix) return null;
      resolved.push({ ...part, block, end });
    }
    return resolved;
  }


  // Offsets in the scan index count normalized words; notebook selectors count
  // UTF-16 characters. Distinguish scan leaves even if their printed labels repeat.
  function scanMatchesForSelection(pages, text, start, end) {
    // Non-ASCII letters and numerals are outside the index alphabet.
    if (/[\p{L}\p{N}]/u.test(text.slice(start, end).replace(/[A-Za-z0-9]/g, ''))) return [];
    const words = Array.from(text.matchAll(/[A-Za-z0-9]+/g));
    const first = words.findIndex(word => word.index + word[0].length > start && word.index < end);
    if (first < 0) return [];
    let last = first;
    while (last + 1 < words.length && words[last + 1].index < end) last++;
    // A page break is verifiable when the clipped spans tile the selection
    // exactly and advance one scan leaf at each boundary. Separate runs on
    // the same leaf can skip OCR text and do not prove continuity.
    const spans = [];
    for (const [leaf, ...bounds] of pages) {
      for (let i = 0; i < bounds.length; i += 2) {
        const from = Math.max(first, bounds[i]);
        const to = Math.min(last + 1, bounds[i + 1]);
        if (from < to) spans.push({ leaf, from, to });
      }
    }
    spans.sort((a, b) => a.from - b.from);
    let cursor = first;
    let previous;
    for (const span of spans) {
      if (span.from !== cursor || (previous !== undefined && span.leaf !== previous + 1)) return [];
      cursor = span.to;
      previous = span.leaf;
    }
    return cursor === last + 1 ? spans.map(span => span.leaf) : [];
  }

  const quoteExcluded = 'script,style,.footnote-ref,.footnote-backref,.heading-permalink,.related-reading,.outline-map-link,[data-reader-exclude]';

  function quotationBlocks(reader, blockSelector) {
    const blocks = new Map();
    const ordered = [];
    const walker = reader.ownerDocument.createTreeWalker(reader, 4 /* SHOW_TEXT */);
    let node;
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (!parent || parent.closest(quoteExcluded)) continue;
      const block = parent.closest(blockSelector);
      if (!block?.id || !reader.contains(block)) continue;
      if (!blocks.has(block.id)) blocks.set(block.id, { node: block, text: '', chunks: [] });
      const entry = blocks.get(block.id);
      const chunk = { node, start: entry.text.length, end: entry.text.length + node.nodeValue.length, block: entry };
      entry.text += node.nodeValue;
      entry.chunks.push(chunk);
      ordered.push(chunk);
    }
    return { blocks, ordered };
  }

  function scanSourceLookup(reader, blockSelector, snapshot) {
    const noteTexts = new Map();
    return id => {
      let block = snapshot?.blocks.get(id);
      if (!block) {
        const node = reader.ownerDocument.getElementById(id);
        if (!node || !reader.contains(node)) return null;
        block = quotationBlocks(node, blockSelector).blocks.get(id);
      }
      if (!block) return null;
      const linked = block.node.closest('.footnote-item[data-source-note]');
      const unlinked = !linked && block.node.closest('.unlinked-notes dd');
      const owner = linked || unlinked;
      const target = linked?.querySelector('.source-note-meta[id]') || unlinked?.previousElementSibling;
      const label = linked?.getAttribute('data-source-note') ??
        (target?.tagName === 'DT' ? target.getAttribute('data-source-note') : null);
      if (!owner || typeof label !== 'string' || target?.id !== 'source-note-' + encodeURIComponent(label)) return block;
      if (!noteTexts.has(owner)) {
        const parts = quotationBlocks(owner, blockSelector).blocks.values();
        noteTexts.set(owner, { id: target.id, label, text: [...parts].map(part => part.text).join(' ') });
      }
      return { ...block, sourceNote: noteTexts.get(owner) };
    };
  }

  function captureQuotation(reader, range, blockSelector, snapshot) {
    if (!range || range.collapsed || !reader.contains(range.startContainer) || !reader.contains(range.endContainer)) return null;
    const { blocks, ordered } = snapshot || quotationBlocks(reader, blockSelector);
    const parts = [];
    let characters = 0;
    for (const chunk of ordered) {
      if (!range.intersectsNode(chunk.node)) continue;
      const start = chunk.node === range.startContainer ? range.startOffset : 0;
      const end = chunk.node === range.endContainer ? range.endOffset : chunk.node.nodeValue.length;
      const exact = chunk.node.nodeValue.slice(start, end);
      if (!exact) continue;
      characters += exact.length;
      if (characters > quoteMaxCharacters) throw new Error('This selection exceeds 20,000 characters. Select a shorter quotation; nothing has been saved or truncated.');
      const previous = parts[parts.length - 1];
      const offset = chunk.start + start;
      if (previous?.anchor === chunk.block.node.id && previous.start + previous.exact.length === offset) previous.exact += exact;
      else parts.push({ anchor: chunk.block.node.id, start: offset, exact });
    }
    // Preserve internal source whitespace, trimming only the selection's outer edges.
    while (parts.length && !parts[0].exact.trim()) parts.shift();
    while (parts.length && !parts[parts.length - 1].exact.trim()) parts.pop();
    if (!parts.length) return null;
    const first = parts[0];
    const leading = first.exact.length - first.exact.trimStart().length;
    first.start += leading;
    first.exact = first.exact.slice(leading);
    parts[parts.length - 1].exact = parts[parts.length - 1].exact.trimEnd();
    if (parts.length > quoteMaxParts) throw new Error('This selection spans too many passages. Select a shorter quotation; nothing has been saved or truncated.');
    return parts.map(part => {
      const text = blocks.get(part.anchor).text;
      const end = part.start + part.exact.length;
      return { ...part, prefix: text.slice(Math.max(0, part.start - quoteContextLength), part.start),
        suffix: text.slice(end, end + quoteContextLength) };
    });
  }

  // A checksum detects edition changes without putting quotation text or
  // personal notes in the URL. Short block keys bound the link length even
  // for imported quotations spanning the maximum 256 separate ranges.
  function quoteChecksum(text) {
    let checksum = 0xcbf29ce484222325n;
    for (let i = 0; i < text.length; i++) {
      checksum = BigInt.asUintN(64, (checksum ^ BigInt(text.charCodeAt(i))) * 0x100000001b3n);
    }
    return checksum.toString(36);
  }

  function sharedSelector(parts) {
    const signature = quoteChecksum(JSON.stringify(parts.map(p => [p.anchor, p.start, p.exact, p.prefix, p.suffix])));
    const ranges = parts.map((part, i) => {
      const key = i ? quoteChecksum(part.anchor) + '-' : '';
      return key + part.start.toString(36) + '-' + part.exact.length.toString(36);
    });
    return ['v1', signature, ...ranges].join('.');
  }

  function sharePath(record) {
    const encode = value => encodeURIComponent(value)
      .replace(/[!'()*]/gu, character => '%' + character.charCodeAt(0).toString(16).toUpperCase());
    const query = record.quote ? '?quote=' + encode(sharedSelector(record.quote.parts)) : '';
    return notebookDocuments[record.documentId].path + query + '#' + encode(record.anchor);
  }

  function comparisonPath(record, page, readerURL) {
    if (record.documentId !== 'thesis' || !validAnchor(record.anchor) || !validAnchor(page.passage) ||
        !Number.isSafeInteger(page.leaf) || page.leaf < 0) throw new Error('Invalid comparison destination.');
    const source = new URL(readerURL);
    const query = new URLSearchParams({ compare: 'n' + page.leaf, passage: page.passage, anchor: record.anchor });
    // Only public reading state travels to the comparison. Names, personal
    // notes, notebook filters and arbitrary incoming parameters stay here.
    const text = normalizeText(source.searchParams.get('q') || '').slice(0, 200);
    if (text) query.set('q', text);
    for (const [key, choices] of [['mode', ['phrase', 'all', 'any']], ['scope', ['all', 'text', 'notes', 'variants']]]) {
      const value = source.searchParams.get(key);
      if (choices.includes(value)) query.set(key, value);
    }
    if (source.searchParams.get('route') === 'honors') {
      query.set('route', 'honors');
      if (validAnchor(source.searchParams.get('step'))) query.set('step', source.searchParams.get('step'));
    }
    if (record.quote) query.set('quote', sharedSelector(record.quote.parts));
    return 'facsimile.html?' + query + '#' + scanFragment(page);
  }

  function readSharedQuotation(reader, selector, firstId, blockSelector) {
    if (!validAnchor(firstId) || selector.length > 6500) return null;
    const [version, signature, ...ranges] = selector.split('.');
    if (version !== 'v1' || !/^[a-z0-9]{1,13}$/u.test(signature) ||
        !ranges.length || ranges.length > quoteMaxParts) return null;
    const selectors = [];
    let characters = 0;
    for (const [index, range] of ranges.entries()) {
      const match = /^(?:([a-z0-9]{1,13})-)?([a-z0-9]{1,5})-([a-z0-9]{1,3})$/u.exec(range);
      if (!match || Boolean(match[1]) !== Boolean(index)) return null;
      const start = parseInt(match[2], 36), length = parseInt(match[3], 36);
      characters += length;
      if (!length || start > 10000000 || characters > quoteMaxCharacters) return null;
      selectors.push({ key: match[1], start, length });
    }
    const { blocks } = quotationBlocks(reader, blockSelector);
    const anchors = new Map();
    if (selectors.length > 1) {
      for (const anchor of blocks.keys()) {
        const key = quoteChecksum(anchor);
        anchors.set(key, anchors.has(key) ? null : anchor);
      }
    }
    const parts = [];
    for (const { key, start, length } of selectors) {
      const anchor = key ? anchors.get(key) : firstId;
      const text = blocks.get(anchor)?.text, end = start + length;
      if (!text || end > text.length) return null;
      parts.push({ anchor, start, exact: text.slice(start, end),
        prefix: text.slice(Math.max(0, start - quoteContextLength), start), suffix: text.slice(end, end + quoteContextLength) });
    }
    const quote = { id: 'shared-quote-' + signature, parts };
    return validQuote(quote, firstId) && sharedSelector(parts) === selector ? quote : null;
  }

  // The earlier transcription placed the Toynbee/Kant variants immediately
  // before this continuation. Old saved and shared quotations use that order.
  function followsTranscriptionOrder(reader, blocks, ordered, ranges) {
    const appendix = reader.querySelector('.transcription-variants');
    const continuation = blocks.get('p-7154addc987c');
    if (!appendix || !continuation || !appendix.contains(blocks.get('p-01c59149a918')?.node)) return false;

    const moved = [], retained = [];
    for (const chunk of ordered) {
      if (!appendix.contains(chunk.node)) retained.push(chunk);
      else if (chunk.block.node.id !== appendix.getAttribute('aria-labelledby')) moved.push(chunk);
    }
    const pivot = retained.indexOf(continuation.chunks[0]);
    if (pivot < 0) return false;
    const source = [...retained.slice(0, pivot), ...moved, ...retained.slice(pivot)];
    const rank = new Map(source.map((chunk, index) => [chunk.node, index]));
    return ranges.every((range, index) => {
      const node = range.startContainer, previous = ranges[index - 1];
      if (!rank.has(node)) return false;
      if (!previous) return true;
      if (previous.endContainer === node) return previous.endOffset <= range.startOffset;
      return rank.get(previous.endContainer) < rank.get(node);
    });
  }

  function quotationRanges(reader, quote, blockSelector, snapshot) {
    const { blocks, ordered } = snapshot || quotationBlocks(reader, blockSelector);
    const resolved = resolveQuoteParts(quote, anchor => blocks.get(anchor));
    if (!resolved) return null;
    const ranges = [];
    for (const part of resolved) {
      for (const chunk of part.block.chunks) {
        const start = Math.max(part.start, chunk.start), end = Math.min(part.end, chunk.end);
        if (end <= start) continue;
        const range = reader.ownerDocument.createRange();
        range.setStart(chunk.node, start - chunk.start);
        range.setEnd(chunk.node, end - chunk.start);
        ranges.push(range);
      }
    }
    if (!ranges.length) return null;
    const split = ranges.some((range, i) => i && ranges[i - 1].compareBoundaryPoints(0, range) >= 0);
    if (split && !followsTranscriptionOrder(reader, blocks, ordered, ranges)) return null;
    return { ranges, node: resolved[0].block.node, split };
  }

  // Suggestions never participate in normal link resolution or scan citations.
  // Only the reader can accept a new location, as a separate notebook entry.
  function suggestQuotation(quote, lookup) {
    if (!validQuote(quote, quote?.parts?.[0]?.anchor)) return null;
    const parts = [];
    for (const { anchor, exact } of quote.parts) {
      const text = lookup(anchor)?.text;
      if (typeof text !== 'string') return null;
      const start = text.indexOf(exact);
      // Count overlapping occurrences too. Even a very close second match
      // makes it unsafe to choose one on behalf of the reader.
      if (start < 0 || text.indexOf(exact, start + 1) !== -1) return null;
      const end = start + exact.length;
      parts.push({ anchor, start, exact, prefix: text.slice(Math.max(0, start - quoteContextLength), start),
        suffix: text.slice(end, end + quoteContextLength) });
    }
    const candidate = { id: quote.id, parts };
    return validQuote(candidate, parts[0].anchor) && !sameQuotation(quote, candidate) ? candidate : null;
  }

  function recoverableQuotation(reader, quote, blockSelector, snapshot = quotationBlocks(reader, blockSelector)) {
    const candidate = suggestQuotation(quote, anchor => snapshot.blocks.get(anchor));
    if (!candidate) return null;
    const found = quotationRanges(reader, candidate, blockSelector, snapshot);
    if (!found || found.split) return null;
    // An edit between two matching pieces could turn them into a different
    // quotation. Recapture the entire span, including all intervening prose.
    const span = found.ranges[0].cloneRange();
    const last = found.ranges[found.ranges.length - 1];
    span.setEnd(last.endContainer, last.endOffset);
    try {
      const parts = captureQuotation(reader, span, blockSelector, snapshot);
      return parts && sameQuotation(candidate, { id: quote.id, parts }) ? candidate : null;
    } catch (_) {
      // A new intervening block can exceed the quotation capture limits.
      return null;
    }
  }

  function nextBookmarkTimestamp(previous, now = Date.now()) {
    if (!Number.isSafeInteger(now) || now < 0) {
      throw new Error('The current edit time is invalid. Your draft is still here; copy your notes before leaving.');
    }
    if (previous && (!Number.isSafeInteger(previous.updatedAt) || previous.updatedAt < 0 || previous.updatedAt >= Number.MAX_SAFE_INTEGER)) {
      throw new Error('This bookmark\'s edit time cannot advance. Your draft is still here; copy your notes before leaving.');
    }
    return Math.max(now, previous ? previous.updatedAt + 1 : 0);
  }

  function sameQuotation(left, right) {
    if (!left || !right) return left === right;
    return left.id === right.id && left.parts.length === right.parts.length &&
      left.parts.every((part, index) => ['anchor', 'start', 'exact', 'prefix', 'suffix']
        .every(field => part[field] === right.parts[index][field]));
  }

  function sameBookmarkVersion(left, right) {
    if (!left || !right) return left === right;
    return ['documentId', 'anchor', 'name', 'note', 'section', 'excerpt', 'updatedAt']
      .every(field => left[field] === right[field]) && sameQuotation(left.quote, right.quote);
  }

  function mutationBookmark(storage, record) {
    const key = bookmarkKey(record);
    const backing = storage.changedWhilePending?.(key);
    return {
      previous: backing
        ? readBookmark(backing.value, record.documentId, record.quote ? undefined : record.anchor, record.quote?.id)
        : storedBookmark(storage, record),
      fromBackingStore: !!backing
    };
  }

  function changedBookmark(previous, fromBackingStore = false) {
    const error = new Error('This passage changed while you were editing. Your draft is still here; review the saved version before replacing it.');
    error.code = 'bookmark-conflict';
    error.saved = previous;
    error.fromBackingStore = fromBackingStore;
    return error;
  }

  function validateBookmarkSave(record) {
    // Keep timestamp defaults and overflow checks in nextBookmarkTimestamp.
    // Validate every other field before reading or replacing a saved record.
    if (validBookmark({ ...record, updatedAt: 0 })) return;
    let message = 'This passage has invalid source information. Reopen the passage before saving.';
    if (typeof record?.name !== 'string') message = 'The bookmark name must be text.';
    else if (record.name.length > 120) message = 'Shorten the bookmark name to 120 characters or fewer.';
    else if (typeof record.note !== 'string') message = 'The personal notes must be text.';
    else if (record.note.length > 10000) message = 'Shorten the personal notes to 10,000 characters or fewer.';
    else if (record.quote !== undefined && !validQuote(record.quote, record.anchor)) {
      message = 'This quotation has invalid source information. Select its text again before saving.';
    }
    throw new Error(message + ' Your draft is still here; nothing was saved.');
  }

  function saveBookmark(storage, record, expected) {
    validateBookmarkSave(record);
    const { previous, fromBackingStore } = mutationBookmark(storage, record);
    // Also inspect durable changes hidden by a failed-write memory overlay.
    if ((expected !== undefined || fromBackingStore) && !sameBookmarkVersion(previous, expected)) {
      throw changedBookmark(previous, fromBackingStore);
    }
    // A reviewed note conflict never authorizes moving a quotation's source selectors.
    if (previous?.quote && !sameQuotation(previous.quote, record.quote)) throw changedBookmark(previous, fromBackingStore);
    return writeBookmark(storage, { ...record, updatedAt: nextBookmarkTimestamp(previous, record.updatedAt) });
  }

  function removeBookmark(storage, record) {
    const { previous, fromBackingStore } = mutationBookmark(storage, record);
    if (!sameBookmarkVersion(previous, record)) throw changedBookmark(previous, fromBackingStore);
    return storage.remove(bookmarkKey(record));
  }

  async function withNotebookLock(getLocks, action) {
    let locks;
    try { locks = getLocks(); } catch (_) { /* Storage-related browser APIs can be denied. */ }
    if (typeof locks?.request !== 'function') return action();
    let entered = false;
    try {
      // One origin-wide lock covers edits, removals, and imports across all readers.
      return await locks.request(notebookFormat, () => { entered = true; return action(); });
    } catch (error) {
      // A denied lock falls back to version checks. Never retry a failed mutation.
      if (entered) throw error;
      return action();
    }
  }

  function writeBookmark(storage, record) {
    return storage.set(bookmarkKey(record), JSON.stringify({ format: bookmarkFormat, version: record.quote ? 2 : 1, ...bookmarkFields(record) }));
  }

  function collectBookmarks(storage) {
    const records = [];
    for (const key of storage.keys(bookmarkPrefix)) {
      const quote = /^reader:bookmark:quote:(thesis|outline|summary):([a-z0-9-]{12,80})$/iu.exec(key);
      const match = /^reader:bookmark:(thesis|outline|summary):(.+)$/u.exec(key);
      if (!quote && !match) continue;
      const record = quote
        ? readBookmark(storage.get(key), quote[1], undefined, quote[2])
        : readBookmark(storage.get(key), match[1], match[2]);
      if (record) records.push(record);
    }
    return records.sort((a, b) => a.documentId.localeCompare(b.documentId) || a.anchor.localeCompare(b.anchor));
  }

  function utf8ByteLength(text) {
    let bytes = 0;
    for (const character of text) {
      const code = character.codePointAt(0);
      bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
    }
    return bytes;
  }

  function serializeNotebook(records) {
    if (records.length > notebookMaxEntries) {
      throw new Error('This notebook exceeds the 10,000-entry backup limit. Export Markdown to keep all your saved text and notes. No stored entries were changed.');
    }
    const text = JSON.stringify({ format: notebookFormat, version: records.some(record => record.quote) ? 2 : 1, bookmarks: records });
    if (text.length > notebookMaxBytes || utf8ByteLength(text) > notebookMaxBytes) {
      throw new Error('This notebook exceeds the 5 MB backup limit. Export Markdown to keep all your notes.');
    }
    // Validate the actual serialized bytes with the importer before offering a
    // backup. Legacy names and damaged entries must not create a file that the
    // same reader cannot restore, nor be silently shortened to make it pass.
    try { parseNotebook(text); }
    catch (_) {
      const detail = records.some(record => typeof record?.name === 'string' && record.name.length > 120)
        ? ' An older bookmark name exceeds 120 characters; shorten that name before trying JSON again.'
        : ' Review the saved entries before trying JSON again.';
      throw new Error('This notebook contains entries that cannot be restored from a JSON backup. Export Markdown to keep all your saved text and notes.' + detail + ' No stored entries were changed.');
    }
    return text;
  }

  function parseNotebook(text) {
    if (typeof text !== 'string' || text.length > notebookMaxBytes || utf8ByteLength(text) > notebookMaxBytes) {
      throw new Error('Choose a notebook backup smaller than 5 MB.');
    }
    let backup;
    try { backup = JSON.parse(text); } catch (_) { throw new Error('This file is not valid JSON. No bookmarks were changed.'); }
    if (!backup || backup.format !== notebookFormat || ![1, 2].includes(backup.version) ||
        !Array.isArray(backup.bookmarks) || backup.bookmarks.length > notebookMaxEntries) {
      throw new Error('Choose a version 1 or 2 Kissinger reading notebook backup. No bookmarks were changed.');
    }
    const unique = new Map();
    for (const value of backup.bookmarks) {
      if (!validBookmark(value) || (backup.version === 1 && value.quote !== undefined)) throw new Error('The backup contains an invalid passage or quotation. No bookmarks were changed.');
      const record = bookmarkFields(value);
      const key = bookmarkKey(record);
      const duplicate = unique.get(key);
      if (duplicate && JSON.stringify(duplicate) !== JSON.stringify(record)) {
        throw new Error('The backup contains conflicting copies of a passage. No bookmarks were changed.');
      }
      unique.set(key, record);
    }
    return [...unique.values()];
  }

  function mergeNotebook(storage, records) {
    let imported = 0;
    let kept = 0;
    let conflicts = 0;
    let persistent = true;
    for (const record of records) {
      const { previous, fromBackingStore } = mutationBookmark(storage, record);
      if (fromBackingStore) {
        // Keep both a session-only contribution and a competing durable edit
        // until the reader reviews them, including independent quotation records.
        kept++;
        conflicts++;
        persistent = false;
        continue;
      }
      // Equal timestamps keep the local copy too: an ambiguous conflict must not
      // discard a locally edited note. Importing the same backup is idempotent.
      if (previous && (previous.updatedAt >= record.updatedAt ||
          (previous.quote && !sameQuotation(previous.quote, record.quote)))) { kept++; continue; }
      if (!writeBookmark(storage, record)) persistent = false;
      imported++;
    }
    return { imported, kept, persistent, conflicts };
  }

  function scanCitation(record, evidence, lookup, verifiedQuotation) {
    if (record.documentId !== 'thesis') return null;
    if (!evidence) return { state: 'unavailable', exact: false, pages: [] };
    if (record.quote && !verifiedQuotation) return { state: 'changed', exact: false, pages: [] };
    if (!record.quote && record.excerpt) {
      const source = lookup(record.anchor);
      // A stable anchor can survive a transcription correction. Evidence for
      // today's paragraph must not be attached to different, previously saved
      // words. Legacy name-only bookmarks have no excerpt to verify.
      if (!source || normalizeText(normalizeText(source.text).slice(0, 1000)) !== normalizeText(record.excerpt)) {
        return { state: 'changed', exact: false, pages: [] };
      }
    }
    const candidates = new Map(), verified = new Map(), matched = new Set(), notes = new Map();
    const markers = [];
    let bodyMatches = false;
    const resolved = record.quote && resolveQuoteParts(record.quote, lookup);
    let exact = !!resolved;
    for (const part of record.quote?.parts || [{ anchor: record.anchor }]) {
      const alignment = evidence.passages?.[part.anchor];
      const source = lookup(part.anchor);
      if (!source || verified.has(part.anchor)) continue;
      if (!alignment) {
        const context = source.sourceNote;
        const note = context && evidence.notes?.[context.id];
        const words = context?.text.match(/[A-Za-z0-9]+/g) || [];
        if (!note?.passages.includes(part.anchor) || notes.has(context.id) || note.label !== context.label ||
            quoteChecksum(words.join(' ').toLowerCase()) !== note.checksum) continue;
        notes.set(context.id, { id: context.id, label: context.label });
        for (const { leaf, witness } of note.pages) {
          candidates.set(context.id + ':' + leaf, {
            leaf, label: evidence.labels[leaf], witness, passage: context.id, noteLabel: context.label,
            url: evidence.scanUrl + '/page/n' + leaf + '/mode/1up',
          });
        }
        for (const { leaf, number, referenceId } of note.markers || []) {
          markers.push({ leaf, number, referenceId, label: evidence.labels[leaf],
            passage: context.id, noteLabel: context.label, url: evidence.scanUrl + '/page/n' + leaf + '/mode/1up' });
        }
        continue;
      }
      const [checksum, ...pages] = alignment;
      const words = source.text.match(/[A-Za-z0-9]+/g) || [];
      if (quoteChecksum(words.join(' ').toLowerCase()) !== checksum) continue;
      verified.set(part.anchor, pages);
      bodyMatches = true;
      for (const [leaf, first] of pages) {
        if (!candidates.has(leaf)) candidates.set(leaf, {
          leaf, label: evidence.labels[leaf], passage: part.anchor,
          witness: words.slice(first, first + 10).join(' ').toLowerCase(),
          url: evidence.scanUrl + '/page/n' + leaf + '/mode/1up',
        });
      }
    }
    for (const part of resolved || []) {
      const hits = scanMatchesForSelection(verified.get(part.anchor) || [], part.block.text, part.start, part.end);
      if (!hits.length) { exact = false; break; }
      for (const leaf of hits) matched.add(leaf);
    }
    const pages = exact ? [...matched].map(leaf => candidates.get(leaf)) : [...candidates.values()];
    return { state: pages.length || markers.length ? 'matched' : 'unmatched', exact, pages,
      ...(notes.size ? { kind: bodyMatches ? 'mixed' : 'source-note', notes: [...notes.values()], markers } : {}) };
  }

  function scanFragment(page) {
    return 'scan-n' + page.leaf + (page.referenceId ? '-note-' + page.number : '');
  }

  function scanPageTitle({ leaf, label, noteLabel, number, referenceId }) {
    const page = label ? (/^(?:\d+|[IVX]+)$/.test(label) ? 'Printed page ' + label : label) : '';
    const identity = noteLabel ? (referenceId ? 'Printed marker for ' : 'Matching words for ') + '[^' + noteLabel + '] · ' : '';
    return identity + page + (referenceId ? ', note ' + number : '') + (page ? ' · ' : '') + 'scan leaf n' + leaf;
  }

  function printedReferencePath(marker) {
    return notebookDocuments.thesis.path + '#' + encodeURIComponent(marker.referenceId);
  }

  function scanCitationDescription(citation, quoted) {
    if (citation.state === 'changed') return quoted
      ? 'The quotation could not be verified against this edition. Its link opens the saved passage.'
      : 'The saved passage excerpt could not be verified against this edition. Its saved text is retained; the link identifies the original passage.';
    if (citation.state === 'unavailable') return 'Original scan evidence could not be loaded.';
    if (citation.state === 'unmatched') return 'This passage has no verified scan match in this edition.';
    if (citation.exact) return 'All selected words are covered by continuous word matches on the listed scan pages. Check the image for spelling and punctuation.';
    if (citation.notes?.length) {
      const description = [];
      if (citation.pages.length) description.push(citation.kind === 'mixed'
        ? 'Word matches refer to the selected paragraphs or whole source notes.'
        : 'Word matches refer to whole source notes. A note can continue onto other pages.');
      if (citation.markers?.length) description.push('Printed markers show where a note was cited. The wording may appear elsewhere.');
      if (quoted) description.push('The complete selection could not be assigned to specific pages.');
      return description.join(' ');
    }
    return quoted ? 'These pages contain matching words in the selected paragraphs. The complete selection could not be assigned to specific pages.'
      : 'These pages contain matching words in this paragraph. A paragraph can continue onto other pages.';
  }

  function citationText(record, citation) {
    const title = record.documentId === 'thesis'
      ? 'Henry A. Kissinger, The Meaning of History: Reflections on Spengler, Toynbee and Kant.'
      : notebookDocuments[record.documentId].label + ' — generated study aid for The Meaning of History.';
    const lines = [title];
    if (citation?.notes?.length) {
      for (const note of citation.notes) lines.push('Source note [^' + note.label + ']. https://dicklesworthstone.github.io/kissinger_undergraduate_thesis/kissinger_thesis.html#' + encodeURIComponent(note.id));
    } else if (record.section) lines.push(record.section);
    if (citation?.exact) {
      for (const page of citation.pages) lines.push(scanPageTitle(page) + '. ' + page.url);
    }
    lines.push('https://dicklesworthstone.github.io/kissinger_undergraduate_thesis/' + sharePath(record));
    if (citation) {
      lines.push('', scanCitationDescription(citation, !!record.quote));
      if (!citation.exact) {
        for (const page of citation.pages) lines.push(scanPageTitle(page) + '. ' + page.url);
      }
      for (const marker of citation.markers || []) {
        lines.push(scanPageTitle(marker) + '. ' + marker.url,
          'Reference in the thesis. https://dicklesworthstone.github.io/kissinger_undergraduate_thesis/' + printedReferencePath(marker));
      }
    }
    return lines.join('\n');
  }

  function notebookMarkdown(records, citations = new Map()) {
    const escape = value => String(value).replace(/([\\`*_{}\[\]<>#!|])/gu, '\\$1');
    const lines = ['# The Meaning of History — Reading notebook', '',
      'Personal notes on the thesis and generated study aids. Passage links point to the published edition.', ''];
    for (const documentId of Object.keys(notebookDocuments)) {
      const entries = records.filter(record => record.documentId === documentId);
      if (!entries.length) continue;
      lines.push(`## ${notebookDocuments[documentId].label}`, '');
      for (const record of entries) {
        const href = 'https://dicklesworthstone.github.io/kissinger_undergraduate_thesis/' +
          sharePath(record);
        lines.push(`### ${escape(record.name || record.section || 'Saved passage')}`, '',
          `[Open ${record.quote ? 'quotation' : 'passage'}](${href})`, '');
        const citation = citations.get(bookmarkKey(record));
        if (citation?.notes?.length) {
          for (const note of citation.notes) lines.push('[Source note ' + escape('[^' + note.label + ']') + '](https://dicklesworthstone.github.io/kissinger_undergraduate_thesis/kissinger_thesis.html#' + encodeURIComponent(note.id) + ')', '');
        } else if (record.section) lines.push(`Section: ${escape(record.section)}`, '');
        if (citation) {
          lines.push(scanCitationDescription(citation, !!record.quote), '');
          for (const page of citation.pages) {
            lines.push('[' + escape(scanPageTitle(page)) + '](' + page.url + ')');
            if (!citation.exact) lines.push('> ' + escape(page.witness));
          }
          if (citation.pages.length) lines.push('');
          for (const marker of citation.markers || []) {
            lines.push('[' + escape(scanPageTitle(marker)) + '](' + marker.url + ') · ' +
              '[Reference in the thesis](https://dicklesworthstone.github.io/kissinger_undergraduate_thesis/' +
              printedReferencePath(marker) + ')', '');
          }
        }
        const quoted = record.quote ? quoteText(record.quote) : record.excerpt;
        if (record.quote) lines.push('**Saved quotation**', '');
        if (quoted) lines.push(...quoted.split('\n').map(line => '> ' + escape(line)), '');
        if (record.note) lines.push('**My notes**', '', ...record.note.split('\n').map(escape), '');
      }
    }
    return lines.join('\n');
  }

  function indexNotebook(records, resolvePassage = () => null) {
    return records.map(record => {
      const passage = resolvePassage(record);
      // Saved text remains authoritative. Older name-only bookmarks can borrow
      // context from the currently loaded document without rewriting storage.
      const section = record.section || passage?.section || '';
      const excerpt = record.quote ? quoteText(record.quote) : record.excerpt || passage?.text || '';
      const fields = [record.name, record.note, section, excerpt];
      return { record, key: bookmarkKey(record), section, excerpt,
        folded: prepareText(fields.join('\n')).folded };
    });
  }

  // A quotation belongs to every passage it touches, including later segments.
  // Repeated ranges in one paragraph still represent one saved entry there.
  function indexPassageBookmarks(records, documentId) {
    const index = new Map();
    const entries = records.filter(record => record.documentId === documentId)
      .sort((left, right) => right.updatedAt - left.updatedAt || bookmarkKey(left).localeCompare(bookmarkKey(right)));
    for (const record of entries) {
      const anchors = new Set(record.quote ? record.quote.parts.map(part => part.anchor) : [record.anchor]);
      for (const anchor of anchors) {
        if (!index.has(anchor)) index.set(anchor, []);
        index.get(anchor).push(record);
      }
    }
    return index;
  }

  function queryNotebook(index, { query = '', scope = 'edition', documentId = 'thesis', kind = 'all', notes = 'all', sort = 'recent' } = {}) {
    const selectedDocument = scope === 'document' ? documentId : Object.hasOwn(notebookDocuments, scope) ? scope : null;
    const expression = prepareQuery(normalizeText(query).slice(0, 200), 'all');
    const scopedEntries = selectedDocument ? index.filter(entry => entry.record.documentId === selectedDocument) : index;
    const matches = scopedEntries.filter(entry => {
      const { record } = entry;
      if (kind === 'quotations' && !record.quote || kind === 'passages' && record.quote) return false;
      if (notes === 'with' && !record.note.trim() || notes === 'without' && record.note.trim()) return false;
      return expression.terms.every(term => entry.folded.includes(term));
    });
    const documents = Object.keys(notebookDocuments);
    const byDocument = (left, right) => documents.indexOf(left.record.documentId) - documents.indexOf(right.record.documentId) ||
      left.section.localeCompare(right.section) || left.record.anchor.localeCompare(right.record.anchor) ||
      (left.record.quote?.parts[0].start || 0) - (right.record.quote?.parts[0].start || 0);
    matches.sort((left, right) => (sort === 'document' ? byDocument(left, right) : right.record.updatedAt - left.record.updatedAt) ||
      byDocument(left, right) || right.record.updatedAt - left.record.updatedAt || left.key.localeCompare(right.key));
    return { matches, expression, scopedCount: scopedEntries.length };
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
    let readingFindNavigation = null;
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

    function navigateTo(target, dialog, { quoteId, restore = false } = {}) {
      if (!target || !reader.contains(target)) return;
      if (dialog) closeDialog(dialog, false);
      maySavePosition = true;
      const hash = `#${encodeURIComponent(target.id)}`;
      bookmarkFragment = hash;
      userScrollIntentUntil = 0;
      clearQuotationHighlight();
      if (!restore) {
        const url = new URL(window.location.href);
        url.hash = hash;
        if (quoteId) url.searchParams.set('quote', quoteId);
        else if (url.searchParams.has('quote')) url.searchParams.delete('quote');
        try { if (window.location.href !== url.href) window.history.pushState(null, '', url); }
        catch (_) { if (window.location.hash !== hash) window.location.hash = hash; }
      }
      readingFindNavigation?.select(target.id);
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
      const scope = node.closest('.transcription-variants') ? 'variants'
        : node.closest('.footnotes,.unlinked-notes') ? 'notes' : 'text';
      passages.push({ node, text, scope, section: sectionStack.filter(Boolean).slice(-2).join(' › ') });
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
    const searchOptions = element('div', 'reader-search-options');
    function searchSelect(id, title, choices) {
      const label = element('label', 'reader-field-label', title);
      label.htmlFor = id;
      const select = element('select', 'reader-input');
      select.id = id;
      for (const [value, title] of choices) {
        const option = element('option', '', title);
        option.value = value;
        select.append(option);
      }
      label.append(select);
      searchOptions.append(label);
      return select;
    }
    const searchMode = searchSelect('readerSearchMode', 'Match', [
      ['phrase', 'Exact phrase'], ['all', 'All words'], ['any', 'Any word']
    ]);
    const hasSourceNotes = passages.some(passage => passage.scope === 'notes');
    const hasVariants = passages.some(passage => passage.scope === 'variants');
    const searchScope = searchSelect('readerSearchScope', 'Search in', [
      ['all', hasVariants ? 'Reading text and source notes' : 'Entire document'],
      ...(hasSourceNotes ? [['text', 'Main text without source notes'], ['notes', 'Source notes only']] : []),
      ...(hasVariants ? [['variants', 'Transcription variants only']] : [])
    ]);
    searchScope.parentElement.hidden = !hasSourceNotes && !hasVariants;
    const searchHelp = element('p', 'reader-status', 'Exact phrase finds the words together. All words and Any word match space-separated terms anywhere in a passage, including within longer words. Punctuation stays literal. The page address keeps your query and filters. Press Enter to focus the results.');
    searchHelp.id = 'readerSearchHelp';
    searchInput.setAttribute('aria-describedby', searchHelp.id);
    searchMode.setAttribute('aria-describedby', searchHelp.id);
    const searchStatus = element('p', 'reader-status', 'Enter a word or phrase to search.');
    searchStatus.id = 'readerSearchStatus';
    searchStatus.setAttribute('role', 'status');
    searchStatus.setAttribute('aria-live', 'polite');
    const searchResults = element('ol', 'reader-search-results');
    searchResults.id = 'readerSearchResults';
    const searchMore = button('Show more results', 'readerSearchMore');
    searchMore.hidden = true;
    const searchEdition = element('a', 'reader-tool-button', 'Search all three documents');
    searchEdition.id = 'readerSearchEdition';
    searchEdition.href = 'index.html';
    search.body.append(searchLabel, searchInput, searchOptions, searchHelp, searchStatus, searchEdition, searchResults, searchMore);
    let searchMatches = [];
    let shownMatches = 0;
    let searchTimer;
    const batchSize = 20;
    let refreshSearchContext = () => {};

    function cleanSearchScope(value) {
      if (value === 'variants' && hasVariants) return value;
      return hasSourceNotes && ['text', 'notes'].includes(value) ? value : 'all';
    }

    function searchURL(anchor) {
      const url = new URL(window.location.href);
      const query = normalizeText(searchInput.value).slice(0, 200);
      const mode = normalizeMode(searchMode.value);
      const scope = cleanSearchScope(searchScope.value);
      if (query) url.searchParams.set('q', query);
      else url.searchParams.delete('q');
      if (mode !== 'phrase') url.searchParams.set('mode', mode);
      else url.searchParams.delete('mode');
      if (scope !== 'all') url.searchParams.set('scope', scope);
      else url.searchParams.delete('scope');
      if (anchor) {
        url.hash = encodeURIComponent(anchor);
        url.searchParams.delete('quote');
      }
      return url;
    }

    function navigateToSearch(target, dialog) {
      if (!target || !reader.contains(target)) return;
      const url = searchURL(target.id);
      // A new search destination replaces any saved quotation identity, even
      // within the same paragraph. Keep the previous destination in history.
      try {
        // Only fragment navigation updates the browser's :target. Keep any
        // accompanying query cleanup in that same history entry.
        if (url.hash !== window.location.hash) {
          window.location.hash = url.hash;
          if (url.href !== window.location.href) window.history.replaceState(null, '', url);
        } else if (url.href !== window.location.href) {
          window.history.pushState(null, '', url);
        }
      } catch (_) { /* The passage link remains usable in local previews. */ }
      navigateTo(target, dialog);
    }

    function updateSearchURL() {
      const url = searchURL();
      if (url.href !== window.location.href) {
        try { window.history.pushState(null, '', url); } catch (_) { /* Search also works in local files. */ }
      }
      refreshSearchContext();
    }

    function updateEditionSearch() {
      const url = new URL('index.html', window.location.href);
      const query = normalizeText(searchInput.value).slice(0, 200);
      if (query) url.searchParams.set('q', query);
      const mode = normalizeMode(searchMode.value);
      if (mode !== 'phrase') url.searchParams.set('mode', mode);
      searchEdition.href = url.href;
    }

    function appendResults() {
      const fragment = document.createDocumentFragment();
      const end = Math.min(shownMatches + batchSize, searchMatches.length);
      for (let index = shownMatches; index < end; index++) {
        const { passage, ranges } = searchMatches[index];
        const item = element('li');
        const link = element('a', 'reader-search-result');
        link.href = searchURL(passage.node.id).href;
        link.dataset.readerTarget = passage.node.id;
        const context = element('span', 'reader-result-context', passage.section || 'Document');
        const snippet = element('span', 'reader-result-snippet');
        for (const part of makeExcerptParts(passage.text, ranges)) {
          snippet.append(part.match ? element('mark', '', part.text) : document.createTextNode(part.text));
        }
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

    function runSearch(writeHistory = false) {
      clearTimeout(searchTimer);
      updateEditionSearch();
      if (writeHistory) updateSearchURL();
      const query = normalizeText(searchInput.value).slice(0, 200);
      searchResults.replaceChildren();
      searchMatches = [];
      shownMatches = 0;
      searchMore.hidden = true;
      if (!query) {
        searchStatus.textContent = 'Enter a word or phrase to search.';
        readingFindNavigation?.setMatches('', [], { writeHistory: false,
          matchMode: searchMode.value, searchScope: cleanSearchScope(searchScope.value) });
        return;
      }
      const preparedQuery = prepareQuery(query, searchMode.value);
      const scope = cleanSearchScope(searchScope.value);
      for (const passage of passages) {
        if (scope === 'all' ? passage.scope === 'variants' : passage.scope !== scope) continue;
        passage.prepared ??= prepareText(passage.text);
        const ranges = findQueryRanges(passage.text, preparedQuery, passage.prepared);
        if (ranges.length) searchMatches.push({ passage, ranges });
      }
      appendResults();
      readingFindNavigation?.setMatches(query, searchMatches, { writeHistory: false,
        matchMode: searchMode.value, searchScope: scope });
    }
    searchInput.addEventListener('input', () => {
      updateEditionSearch();
      // An old result must never remain selectable while a new query is pending.
      searchResults.replaceChildren();
      searchMatches = [];
      shownMatches = 0;
      searchMore.hidden = true;
      const query = normalizeText(searchInput.value).slice(0, 200);
      searchStatus.textContent = query ? 'Searching…' : 'Enter a word or phrase to search.';
      readingFindNavigation?.setMatches(query, [], { searching: !!query,
        matchMode: searchMode.value, searchScope: cleanSearchScope(searchScope.value) });
      clearTimeout(searchTimer);
      searchTimer = setTimeout(runSearch, 140);
    });
    searchInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); runSearch(true); searchResults.querySelector('a')?.focus(); }
    });
    for (const control of [searchMode, searchScope]) control.addEventListener('change', () => runSearch(true));
    searchMore.addEventListener('click', appendResults);
    searchResults.addEventListener('click', (event) => {
      const link = event.target.closest('a[data-reader-target]');
      if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigateToSearch(document.getElementById(link.dataset.readerTarget), search.dialog);
      readingFindNavigation?.select(link.dataset.readerTarget, { scroll: true });
    });
    searchButton.addEventListener('click', () => openDialog(search.dialog, searchButton, searchInput));
    const incomingQuery = normalizeText(new URLSearchParams(window.location.search).get('q')).slice(0, 200);
    function restoreSearch() {
      const params = new URLSearchParams(window.location.search);
      searchInput.value = normalizeText(params.get('q')).slice(0, 200);
      searchMode.value = normalizeMode(params.get('mode'));
      searchScope.value = cleanSearchScope(params.get('scope'));
      runSearch();
      refreshSearchContext();
    }
    restoreSearch();
    if (!globalThis.ReaderFind || !globalThis.ReaderFindNavigation) window.addEventListener('popstate', restoreSearch);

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
    const noteSources = element('a', 'reader-tool-button', 'Explore source and cited passages');
    noteSources.id = 'readerNoteSources';
    const noteClose = button('Close and return');
    noteClose.addEventListener('click', () => closeDialog(note.dialog));
    noteFooter.append(noteGoTo, noteSources, noteClose);
    note.body.append(noteContent, noteFooter);

    // Use the same original note identities as Sources. Repeated references
    // share one choice, regardless of their printed page or footnote number.
    function prepareSourceCollection(api) {
      const notes = new Map();
      for (const node of reader.querySelectorAll('.footnote-item[data-source-note], dt[data-source-note]')) {
        const id = node.matches('dt') ? node.id : node.querySelector('.source-note-meta[id]')?.id;
        try { notes.set(id, api.validateNote({ id, label: node.dataset.sourceNote })); }
        catch { /* Never attach a choice to a missing or mismatched label. */ }
      }
      const collection = api.createCollection({ notes: [...notes.values()], storage: () => localStorage });
      const actions = element('div', 'reader-note-footer');
      const toggle = button('', 'readerNoteCollect');
      const view = element('a', 'reader-tool-button');
      view.id = 'readerNoteCollection';
      view.href = 'sources.html?collection=1#sources-collection';
      view.target = '_blank';
      view.rel = 'noopener';
      const retry = button('Retry saving', 'readerNoteRetry');
      const keep = button('Keep my collection changes', 'readerNoteKeep');
      const backup = button('Back up collection', 'readerNoteBackup');
      const status = element('p', 'reader-status');
      status.id = 'readerNoteCollectionStatus';
      status.setAttribute('role', 'status');
      actions.append(toggle, view, retry, keep, backup);
      noteFooter.before(actions, status);
      let current;

      function render(info, error = '') {
        const selected = collection.has(current.id);
        toggle.textContent = selected ? 'Remove from collection' : 'Save to source collection';
        toggle.setAttribute('aria-pressed', String(selected));
        // A new tab can only show durable choices. Offer a portable file
        // directly here if pending additions would be missing from that view.
        view.hidden = !info.readable || !!info.pending;
        view.textContent = 'View saved sources (' + info.selected + ') ↗';
        view.setAttribute('aria-label', 'View saved sources (' + info.selected + ') in a new tab');
        retry.hidden = info.readable && !info.pending && !info.failure;
        keep.hidden = !info.conflicts;
        backup.hidden = !info.pending || !info.selected;
        const messages = [error];
        if (info.pending) {
          messages.push('Collection changes are only in this tab. Retry saving before leaving the reader.');
          if (info.selected) messages.push('You can also back up your selections and import them in Sources.');
        } else if (!info.readable) messages.push('Browser storage is unavailable. Changes will stay in this tab.');
        if (info.conflicts) messages.push('Another tab changed the same sources. Keep my collection changes overwrites those choices.');
        if (info.unreadable) messages.push('Some existing entries could not be read and were left untouched.');
        status.textContent = messages.filter(Boolean).join(' ');
        status.hidden = !status.textContent;
        if (actions.contains(document.activeElement) && document.activeElement.hidden) toggle.focus({ preventScroll: true });
      }

      toggle.addEventListener('click', () => {
        // Honor the action displayed, even if another tab wrote the same
        // choice just before our storage event arrived.
        try { render(collection.set(current.id, toggle.getAttribute('aria-pressed') !== 'true')); }
        catch (error) { render(collection.information(), error.message); }
      });
      retry.addEventListener('click', () => render(collection.retry()));
      keep.addEventListener('click', () => render(collection.retry({ keepLocal: true })));
      backup.addEventListener('click', () => {
        try {
          downloadNotebook(api.serializeBackup(collection.exportBackup()), 'kissinger-source-collection-backup.json', 'application/json');
        } catch (error) { render(collection.information(), 'Collection backup failed. ' + error.message); }
      });
      function refresh() {
        if (current && note.dialog.open) render(collection.refresh());
      }
      window.addEventListener('storage', event => {
        if (event.key === null || event.key.startsWith(api.PREFIX)) refresh();
      });
      window.addEventListener('pageshow', refresh);
      return (id, label) => {
        current = notes.get(id);
        if (current?.label !== label) current = null;
        actions.hidden = !current;
        status.hidden = true;
        if (current) render(collection.refresh());
      };
    }
    let showSourceCollection;
    reader.addEventListener('click', (event) => {
      const link = event.target.closest('a[href^="#"]');
      if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !link.closest('.footnote-ref')) return;
      const target = hashTarget(link.getAttribute('href'));
      if (!target || !reader.contains(target) || !target.classList.contains('footnote-item')) return;
      const clone = target.cloneNode(true);
      // Notebook controls belong to the live reading passage; cloned buttons
      // have no event handlers and must not appear in a footnote preview.
      clone.querySelectorAll('.footnote-backref, .reader-saved-passage').forEach((node) => node.remove());
      // One source note can be cited from several places. Show only the
      // printed marker belonging to the reference that opened this preview.
      for (const location of clone.querySelectorAll('[data-printed-citation]')) {
        if (location.dataset.printedCitation !== link.id) location.remove();
      }
      clone.removeAttribute('id');
      clone.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
      noteContent.replaceChildren(...clone.childNodes);
      note.title.textContent = `Footnote ${normalizeText(link.textContent).replace(/[\[\]]/g, '')}`;
      const stableTarget = target.querySelector('.source-note-meta[id]') || target;
      noteGoTo.href = `#${encodeURIComponent(stableTarget.id)}`;
      noteGoTo.dataset.readerTarget = stableTarget.id;
      noteSources.hidden = !stableTarget.id.startsWith('source-note-');
      noteSources.href = `sources.html#${encodeURIComponent(stableTarget.id)}`;
      if (documentId === 'thesis' && globalThis.SourceCollection) {
        showSourceCollection ??= prepareSourceCollection(globalThis.SourceCollection);
        showSourceCollection(stableTarget.id, target.dataset.sourceNote);
      }
      if (openDialog(note.dialog, link, noteClose)) event.preventDefault();
    });
    noteContent.addEventListener('click', (event) => {
      const link = event.target.closest('a[href^="#"]');
      if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = hashTarget(link.getAttribute('href'));
      if (!target || !reader.contains(target)) return;
      event.preventDefault();
      navigateTo(target, note.dialog);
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
    const incomingSearch = button('', 'readerIncomingSearch');
    incomingSearch.setAttribute('aria-haspopup', 'dialog');
    incomingSearch.setAttribute('aria-controls', search.dialog.id);
    refreshSearchContext = () => {
      const query = normalizeText(new URLSearchParams(window.location.search).get('q')).slice(0, 200);
      incomingSearch.hidden = !query;
      const label = query.length > 45 ? query.slice(0, 45) + '…' : query;
      incomingSearch.textContent = `Search results for “${label}”`;
      incomingSearch.title = query;
    };
    incomingSearch.addEventListener('click', () => {
      restoreSearch();
      openDialog(search.dialog, incomingSearch, searchInput);
    });
    sessionTools.append(incomingSearch);
    refreshSearchContext();
    if (incomingQuery) {
      const incomingTarget = hashTarget(window.location.hash);
      if (incomingTarget && reader.contains(incomingTarget)) {
        incomingTarget.classList.add('reader-passage-current');
        setTimeout(() => incomingTarget.classList.remove('reader-passage-current'), 5000);
      }
    }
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
    const bookmarks = makeDialog('readerBookmarksDialog', 'Bookmarks', 'Close bookmarks');
    const bookmarkToggle = dialogTrigger('Bookmarks', 'readerBookmarksToggle', bookmarks.dialog);
    const bookmarkSection = element('p', 'reader-result-context');
    const bookmarkScan = element('details', 'reader-bookmark-scan');
    bookmarkScan.hidden = true;
    const bookmarkExcerpt = element('blockquote', 'reader-bookmark-excerpt');
    const recoveryPanel = element('section', 'reader-passage-bookmarks');
    recoveryPanel.id = 'readerQuoteRecovery';
    recoveryPanel.hidden = true;
    const recoveryTitle = element('h3', '', 'Review the current wording');
    recoveryTitle.id = 'readerQuoteRecoveryTitle';
    recoveryPanel.setAttribute('aria-labelledby', recoveryTitle.id);
    const recoveryText = element('p', 'reader-status');
    const recoveryPreview = element('div', 'reader-result-snippet');
    const recoveryActions = element('div', 'reader-bookmark-actions');
    const previewRecovery = element('a', 'reader-tool-button', 'Read match in a new tab');
    previewRecovery.target = '_blank';
    previewRecovery.rel = 'noopener noreferrer';
    const saveRecovery = button('Save linked copy', 'readerQuoteRecoverySave');
    recoveryActions.append(previewRecovery, saveRecovery);
    recoveryPanel.append(recoveryTitle, recoveryText, recoveryPreview, recoveryActions);
    let recoveryCandidate = null;
    const bookmarkLabel = element('label', 'reader-field-label', 'Bookmark name (optional)');
    const bookmarkName = element('input', 'reader-input');
    bookmarkName.id = bookmarkLabel.htmlFor = 'readerBookmarkName';
    bookmarkName.maxLength = 120;
    const bookmarkNoteLabel = element('label', 'reader-field-label', 'Your notes (optional)');
    const bookmarkNote = element('textarea', 'reader-input reader-bookmark-note');
    bookmarkNote.id = bookmarkNoteLabel.htmlFor = 'readerBookmarkNote';
    bookmarkNote.maxLength = 10000;
    bookmarkNote.rows = 4;
    bookmarkNote.placeholder = 'Questions, connections, or your interpretation of this passage';
    const bookmarkSave = button('Save passage', 'readerBookmarkSave');
    const copyLink = button('Copy passage link', 'readerBookmarkCopy');
    const copyCitation = button('Copy citation', 'readerBookmarkCitation');
    const bookmarkActions = element('div', 'reader-bookmark-actions');
    bookmarkActions.append(bookmarkSave, copyLink, copyCitation);
    const manualLink = element('input', 'reader-input');
    manualLink.readOnly = true;
    manualLink.hidden = true;
    manualLink.setAttribute('aria-label', 'Passage link to copy');
    const manualCitation = element('textarea', 'reader-input');
    manualCitation.readOnly = true;
    manualCitation.hidden = true;
    manualCitation.rows = 7;
    manualCitation.setAttribute('aria-label', 'Citation to copy');
    const bookmarkStatus = element('p', 'reader-status');
    bookmarkStatus.setAttribute('role', 'status');
    const bookmarkConflictPanel = element('section', 'reader-notebook-tools');
    bookmarkConflictPanel.id = 'readerBookmarkConflict';
    bookmarkConflictPanel.hidden = true;
    const conflictTitle = element('h3', '', 'Review the saved version');
    conflictTitle.id = 'readerBookmarkConflictTitle';
    bookmarkConflictPanel.setAttribute('aria-labelledby', conflictTitle.id);
    const conflictName = element('p', 'reader-result-context');
    const conflictNote = element('blockquote', 'reader-bookmark-excerpt');
    conflictNote.id = 'readerBookmarkConflictNote';
    conflictNote.style.whiteSpace = 'pre-wrap';
    const useSavedBookmark = button('Use saved version', 'readerBookmarkUseSaved');
    const replaceSavedBookmark = button('Replace saved version with my edits', 'readerBookmarkReplace');
    const conflictActions = element('div', 'reader-bookmark-actions');
    conflictActions.append(useSavedBookmark, replaceSavedBookmark);
    bookmarkConflictPanel.append(conflictTitle,
      element('p', 'reader-status', 'Your edits remain above. Copy anything you want to combine before choosing which version to keep.'),
      conflictName, conflictNote, conflictActions);
    const bookmarkScopeLabel = element('label', 'reader-field-label', 'Show saved passages from');
    const bookmarkScope = element('select', 'reader-input');
    bookmarkScope.id = bookmarkScopeLabel.htmlFor = 'readerBookmarkScope';
    for (const [value, text] of [['document', 'This document'], ['edition', 'All three documents'],
      ['thesis', 'The thesis'], ['outline', 'Mindmap outline'], ['summary', 'Summary & questions']]) {
      const option = element('option', '', text);
      option.value = value;
      bookmarkScope.append(option);
    }
    const notebookControls = element('section', 'reader-notebook-controls');
    notebookControls.setAttribute('aria-label', 'Search saved notebook');
    const notebookQueryLabel = element('label', 'reader-field-label', 'Search your notebook');
    const notebookQuery = element('input', 'reader-input');
    notebookQuery.id = notebookQueryLabel.htmlFor = 'readerNotebookSearch';
    notebookQuery.type = 'search';
    notebookQuery.maxLength = 200;
    notebookQuery.autocomplete = 'off';
    notebookQuery.placeholder = 'Names, personal notes, quotations, or sections';
    const notebookHint = element('p', 'reader-status', 'All typed words must occur somewhere in an entry. Search and filters stay in this page; unsaved edits are not searched or exported.');
    notebookHint.id = 'readerNotebookSearchHint';
    notebookQuery.setAttribute('aria-describedby', notebookHint.id);
    const notebookFilters = element('div', 'reader-notebook-filters');
    const documentField = element('div');
    documentField.append(bookmarkScopeLabel, bookmarkScope);
    notebookFilters.append(documentField);
    function notebookSelect(label, id, options) {
      const field = element('div');
      const caption = element('label', 'reader-field-label', label);
      const control = element('select', 'reader-input');
      control.id = caption.htmlFor = id;
      for (const [value, text] of options) {
        const option = element('option', '', text);
        option.value = value;
        control.append(option);
      }
      field.append(caption, control);
      notebookFilters.append(field);
      return control;
    }
    const notebookKind = notebookSelect('Entry type', 'readerNotebookKind', [['all', 'All entries'], ['quotations', 'Exact quotations'], ['passages', 'Whole passages']]);
    const notebookNotes = notebookSelect('Personal notes', 'readerNotebookNotes', [['all', 'With or without notes'], ['with', 'With notes'], ['without', 'Without notes']]);
    const notebookSort = notebookSelect('Sort entries', 'readerNotebookSort', [['recent', 'Recent edits'], ['document', 'Document and section']]);
    const notebookClear = button('Clear notebook filters', 'readerNotebookClear');
    const exportMatching = button('Export matching Markdown', 'readerNotebookExportMatching');
    const notebookFilterActions = element('div', 'reader-bookmark-actions');
    notebookFilterActions.append(notebookClear, exportMatching);
    const notebookCount = element('p', 'reader-status');
    notebookCount.id = 'readerNotebookCount';
    notebookCount.setAttribute('role', 'status');
    notebookCount.setAttribute('aria-live', 'polite');
    notebookControls.append(notebookQueryLabel, notebookQuery, notebookHint, notebookFilters, notebookFilterActions, notebookCount);
    const bookmarkList = element('ul', 'reader-search-results reader-bookmarks');
    bookmarkList.id = 'readerNotebookResults';
    notebookQuery.setAttribute('aria-controls', bookmarkList.id);
    const notebookMore = button('Show more entries', 'readerNotebookMore');
    notebookMore.hidden = true;
    notebookMore.setAttribute('aria-controls', bookmarkList.id);
    const notebookTools = element('section', 'reader-notebook-tools');
    const notebookActions = element('div', 'reader-bookmark-actions');
    const exportBackup = button('Export backup', 'readerNotebookExport');
    const exportMarkdown = button('Export Markdown', 'readerNotebookMarkdown');
    const importBackup = button('Import backup', 'readerNotebookImport');
    const importFile = element('input');
    importFile.type = 'file';
    importFile.accept = '.json,application/json';
    importFile.hidden = true;
    importFile.id = 'readerNotebookFile';
    importFile.setAttribute('aria-label', 'Reading notebook backup');
    notebookActions.append(exportBackup, exportMarkdown, importBackup, importFile);
    const notebookStatus = element('p', 'reader-status');
    notebookStatus.id = 'readerNotebookStatus';
    notebookStatus.setAttribute('aria-live', 'polite');
    notebookTools.append(element('h3', '', 'Back up your reading notebook'),
      element('p', 'reader-status', 'Full exports include every saved passage, exact quotation, and note from all three documents, regardless of filters. Export matching Markdown above keeps just your filtered selection. Import merges a backup, keeping any newer notes already in this browser. Files stay on your device.'),
      notebookActions, notebookStatus);
    const passageBookmarks = element('section', 'reader-passage-bookmarks');
    passageBookmarks.id = 'readerPassageBookmarks';
    passageBookmarks.hidden = true;
    const passageBookmarksTitle = element('h3', '', 'Saved in this passage');
    passageBookmarksTitle.id = 'readerPassageBookmarksTitle';
    passageBookmarks.setAttribute('aria-labelledby', passageBookmarksTitle.id);
    const passageBookmarksStatus = element('p', 'reader-status');
    passageBookmarksStatus.id = 'readerPassageBookmarksStatus';
    passageBookmarksStatus.setAttribute('role', 'status');
    const passageBookmarkLabel = element('label', 'reader-field-label', 'Choose a saved entry');
    const passageBookmarkChoice = element('select', 'reader-input');
    passageBookmarkChoice.id = passageBookmarkLabel.htmlFor = 'readerPassageBookmarkChoice';
    passageBookmarkChoice.setAttribute('aria-describedby', passageBookmarksStatus.id);
    const passageBookmarkRead = element('a', 'reader-tool-button');
    passageBookmarkRead.id = 'readerPassageBookmarkRead';
    passageBookmarks.append(passageBookmarksTitle, passageBookmarksStatus, passageBookmarkLabel, passageBookmarkChoice, passageBookmarkRead);
    bookmarks.body.append(passageBookmarks, element('h3', '', 'Current passage or quotation'), bookmarkSection, bookmarkExcerpt, bookmarkScan, recoveryPanel,
      bookmarkLabel, bookmarkName, bookmarkNoteLabel, bookmarkNote, bookmarkActions, bookmarkStatus, manualLink, manualCitation, bookmarkConflictPanel,
      element('h3', '', 'Saved notebook'), notebookControls, bookmarkList, notebookMore, notebookTools);
    let currentPassage;
    const passageById = new Map(passages.map(passage => [passage.node.id, passage]));
    const bookmarkDrafts = new Map();
    const pendingBookmarks = new Set();
    let bookmarkBase = null;
    let bookmarkConflict = null;
    const mutateNotebook = action => withNotebookLock(() => navigator.locks, action);
    const notebookPageSize = 40;
    let notebookLimit = notebookPageSize;
    let notebookIndex = [];
    let notebookMatches = [];
    let notebookExpression = prepareQuery('', 'all');
    let notebookScopeChosen = false;
    let passageBookmarkIndex = new Map();
    const passageBookmarkMarkers = new Map();
    let activeBookmarkPassage = null;

    let quotationTimer;
    let fallbackQuotation = null;

    function matchesFallbackSelection(selection) {
      return fallbackQuotation && selection?.rangeCount === fallbackQuotation.ranges.length &&
        fallbackQuotation.ranges.every((saved, index) => {
          const current = selection.getRangeAt(index);
          return current.startContainer === saved.startContainer && current.startOffset === saved.startOffset &&
            current.endContainer === saved.endContainer && current.endOffset === saved.endOffset;
        });
    }

    function clearQuotationHighlight() {
      clearTimeout(quotationTimer);
      window.CSS?.highlights?.delete('reader-saved-quote');
      if (fallbackQuotation) {
        const selection = window.getSelection();
        if (matchesFallbackSelection(selection)) selection.removeAllRanges();
        fallbackQuotation = null;
      }
    }

    function quotationId() {
      const bytes = new Uint32Array(4);
      window.crypto.getRandomValues(bytes);
      return 'quote-' + [...bytes].map(value => value.toString(16).padStart(8, '0')).join('');
    }

    function savedQuotePassage(record) {
      return { documentId: record.documentId, anchor: record.anchor,
        section: record.section, text: quoteText(record.quote), quote: record.quote };
    }

    function quoteUnavailable() {
      return 'This quotation no longer matches its saved location in this edition. Its exact text and notes are retained for editing or export.';
    }

    function openQuotation(record, dialog, shared = null, restore = false) {
      const resolved = quotationRanges(reader, record.quote, blockSelector);
      if (!resolved) {
        bookmarkStatus.textContent = quoteUnavailable();
        announce(quoteUnavailable());
        return false;
      }
      navigateTo(resolved.node, dialog, { quoteId: shared || record.quote.id, restore });
      const destination = window.location.href;
      // Find highlighting can split and normalize text nodes in browsers without
      // CSS Highlights. Resolve fresh ranges after all navigation paint callbacks,
      // including popstate/hashchange find restoration, have finished.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (window.location.href !== destination) return;
        const located = quotationRanges(reader, record.quote, blockSelector);
        if (!located) {
          bookmarkStatus.textContent = quoteUnavailable();
          announce(quoteUnavailable());
          return;
        }
        clearTimeout(quotationTimer);
        let completeHighlight = true;
        if (window.CSS?.highlights && typeof window.Highlight === 'function') {
          window.CSS.highlights.set('reader-saved-quote', new window.Highlight(...located.ranges));
          quotationTimer = setTimeout(() => window.CSS.highlights.delete('reader-saved-quote'), 10000);
        } else {
          // Separate ranges never select excluded note numbers or generated UI.
          // Some older browsers retain only the first range; explain that limit.
          const selection = window.getSelection();
          selection.removeAllRanges();
          for (const range of located.ranges) selection.addRange(range);
          completeHighlight = selection.rangeCount === located.ranges.length;
          if (selection.rangeCount) {
            const ranges = Array.from({ length: selection.rangeCount }, (_, index) => {
              const { startContainer, startOffset, endContainer, endOffset } = selection.getRangeAt(index);
              return { startContainer, startOffset, endContainer, endOffset };
            });
            fallbackQuotation = { record, ranges };
          }
        }
        const bounds = located.ranges[0].getBoundingClientRect();
        const offset = Math.min(header.getBoundingClientRect().height + 16, window.innerHeight / 3);
        window.scrollTo({ top: Math.max(0, bounds.top + window.scrollY - offset), behavior: 'instant' });
        const label = record.fromSharedLink ? 'Shared quotation' : 'Saved quotation';
        let message = label + ' located.';
        if (located.split) message += ' The quotation continues in the main text after the transcription variants.';
        if (!completeHighlight) message += ' This browser highlights only its first segment; open Bookmarks for the complete quotation.';
        announce(message);
      }));
      return true;
    }


    function clearBookmarkConflict() {
      bookmarkConflict = null;
      bookmarkConflictPanel.hidden = true;
    }

    function showBookmarkConflict(saved, fromBackingStore = false) {
      const record = currentBookmark();
      if (!record) return;
      bookmarkConflict = { key: bookmarkKey(record), saved, fromBackingStore };
      conflictName.textContent = saved ? saved.name || saved.section || 'Saved passage' : 'Bookmark removed';
      conflictNote.textContent = saved ? saved.note || 'The saved version has no personal notes.' :
        'This bookmark was removed while you were editing. Your draft has not been discarded.';
      replaceSavedBookmark.textContent = saved ? 'Replace saved version with my edits' : 'Save my edits as a new bookmark';
      useSavedBookmark.textContent = saved ? 'Use saved version' : 'Discard my draft';
      bookmarkConflictPanel.hidden = false;
    }

    function currentBookmark() {
      if (!currentPassage) return null;
      const record = {
        documentId: currentPassage.documentId || documentId,
        anchor: currentPassage.node?.id || currentPassage.anchor,
        name: bookmarkName.value.trim(), note: bookmarkNote.value,
        section: currentPassage.section.slice(0, 500), excerpt: currentPassage.text.slice(0, 1000),
        updatedAt: Date.now()
      };
      if (currentPassage.quote) record.quote = currentPassage.quote;
      const saved = storedBookmark(storage, record);
      if (saved) {
        // Editing a name or personal note does not replace the source material
        // captured when the entry was saved, even if its stable anchor remains.
        record.section = saved.section || record.section;
        record.excerpt = saved.excerpt || record.excerpt;
      }
      return record;
    }

    let scanEvidence;
    function showBookmarkScan(record, blocks, verifiedQuotation) {
      bookmarkScan.hidden = true;
      bookmarkScan.replaceChildren();
      if (record.documentId !== documentId || documentId !== 'thesis') return;
      scanEvidence ??= JSON.parse(document.getElementById('reader-scan-evidence')?.textContent || 'null');
      const lookup = scanSourceLookup(reader, blockSelector, blocks && { blocks });
      const citation = scanCitation(record, scanEvidence, lookup, verifiedQuotation);
      if (citation?.state !== 'matched') return;
      bookmarkScan.hidden = false;
      bookmarkScan.append(element('summary', '', citation.exact ? 'Scan matches for the selected words' :
        citation.kind === 'source-note' ? 'Original scan evidence for source notes' :
          'Original scan matches for ' + (record.quote?.parts.length > 1 ? 'these passages' : 'this passage')));
      bookmarkScan.append(element('p', '', scanCitationDescription(citation, !!record.quote)));
      const list = element('ul');
      for (const page of [...citation.pages, ...(citation.markers || [])]) {
        const item = element('li');
        const link = element('a', '', scanPageTitle(page));
        link.href = 'facsimile.html#' + scanFragment(page);
        const image = element('a', '', 'Open image');
        image.href = page.url;
        const compare = element('a', '', 'Compare with transcription');
        compare.href = comparisonPath(record, page, window.location.href);
        // Verification must not discard a name or note still being edited.
        compare.target = '_blank';
        compare.rel = 'noopener noreferrer';
        compare.setAttribute('aria-label', 'Compare with transcription (opens in a new tab)');
        item.append(link, ' · ', compare, ' · ', image);
        if (page.referenceId) {
          const reference = element('a', '', 'Reference in the thesis');
          reference.href = printedReferencePath(page);
          reference.target = '_blank';
          reference.rel = 'noopener noreferrer';
          item.append(' · ', reference);
        } else if (!citation.exact) item.append(element('p', '', '“' + page.witness + '”'));
        list.append(item);
      }
      bookmarkScan.append(list);
    }

    function showQuoteRecovery(record, snapshot) {
      recoveryCandidate = null;
      recoveryPanel.hidden = !snapshot;
      recoveryPreview.replaceChildren();
      previewRecovery.removeAttribute('href');
      if (!snapshot) return;
      recoveryCandidate = recoverableQuotation(reader, record.quote, blockSelector, snapshot);
      recoveryActions.hidden = !recoveryCandidate;
      if (!recoveryCandidate) {
        recoveryText.textContent = 'No single exact match was found across the original passages. Select the wording again in the reader to save a separate quotation.';
        return;
      }
      recoveryText.textContent = 'The same words appear once in the original passages. Check the surrounding text below. Save any edits first, then save a separate copy with your name and notes. The original entry will stay in your notebook.';
      const parts = recoveryCandidate.parts;
      recoveryPreview.append(parts[0].prefix, element('mark', '', quoteText(recoveryCandidate)), parts[parts.length - 1].suffix);
      previewRecovery.href = sharePath({ ...record, quote: recoveryCandidate });
    }

    saveRecovery.addEventListener('click', async () => {
      const original = bookmarkBase, candidate = recoveryCandidate;
      if (!candidate || !original?.quote || saveRecovery.disabled) return;
      const key = bookmarkKey(original);
      const reviewing = () => recoveryCandidate === candidate && !bookmarkDrafts.has(key);
      pendingBookmarks.add(key);
      updateSaveButton();
      try {
        const result = await mutateNotebook(() => {
          const { previous, fromBackingStore } = mutationBookmark(storage, original);
          if (!reviewing() || fromBackingStore || !sameBookmarkVersion(previous, original)) {
            throw new Error('The saved quotation or your edits changed. Review the entry again before making a copy.');
          }
          const fresh = recoverableQuotation(reader, original.quote, blockSelector);
          if (!sameQuotation(fresh, candidate)) {
            throw new Error('The text changed during review. Reopen the entry to check the latest wording.');
          }
          // A second tab may have accepted this same match while we waited.
          const existing = collectBookmarks(storage).find(item => item.documentId === documentId &&
            item.name === original.name && item.note === original.note && item.quote &&
            sameQuotation(item.quote, { ...fresh, id: item.quote.id }));
          if (existing) return { copy: existing, existing: true, persisted: !storage.hasPending(bookmarkKey(existing)) };
          const copy = { ...original, section: (passageById.get(original.anchor)?.section || '').slice(0, 500),
            excerpt: quoteText(fresh).slice(0, 1000), quote: { ...fresh, id: quotationId() }, updatedAt: Date.now() };
          return { copy, persisted: saveBookmark(storage, copy, null) };
        });
        if (reviewing()) {
          chooseBookmark(savedQuotePassage(result.copy), bookmarks.dialog.open);
          bookmarkStatus.textContent = (result.existing ? 'Opened the existing linked copy.' : 'Saved a linked copy.') +
            ' Your original entry is unchanged.' + (result.persisted ? '' : ' This copy is saved for this visit only. Export a backup before leaving.');
        }
        refreshBookmarkList();
      } catch (error) {
        if (recoveryCandidate === candidate) bookmarkStatus.textContent = error.message;
      } finally {
        pendingBookmarks.delete(key);
        updateSaveButton();
      }
    });

    function chooseBookmark(passage, focus = false) {
      currentPassage = passage;
      copyLink.disabled = copyCitation.disabled = bookmarkName.disabled = bookmarkNote.disabled = false;
      const record = currentBookmark();
      copyLink.textContent = record.quote ? 'Copy quotation link' : 'Copy passage link';
      manualLink.ariaLabel = record.quote ? 'Quotation link to copy' : 'Passage link to copy';
      const saved = storedBookmark(storage, record);
      const draft = bookmarkDrafts.get(bookmarkKey(record));
      bookmarkBase = draft ? draft.base : saved;
      clearBookmarkConflict();
      bookmarkSection.textContent = notebookDocuments[record.documentId].label + (record.section ? ' · ' + record.section : '');
      bookmarkExcerpt.textContent = (record.quote ? quoteText(record.quote) : previewText(record.excerpt)) || 'This passage is not available in the current document. Its saved notes are retained.';
      bookmarkExcerpt.classList.toggle('reader-bookmark-quotation', !!record.quote);
      const snapshot = record.quote && record.documentId === documentId ? quotationBlocks(reader, blockSelector) : null;
      const verifiedQuotation = snapshot && quotationRanges(reader, record.quote, blockSelector, snapshot);
      showBookmarkScan(record, snapshot?.blocks, verifiedQuotation);
      showQuoteRecovery(record, saved && !verifiedQuotation ? snapshot : null);
      bookmarkName.value = draft?.name ?? saved?.name ?? '';
      bookmarkNote.value = draft?.note ?? saved?.note ?? '';
      bookmarkStatus.textContent = draft ? 'Unsaved changes. Save this entry to keep them.' :
        snapshot && !verifiedQuotation ? quoteUnavailable() :
        record.quote ? 'Exact quotation selected. Save it with your optional name and notes; you can save several quotations from one passage.' :
        'Select text in the reader to save an exact quotation, or save this whole passage. Save your name and notes before leaving the page.';
      manualLink.hidden = manualCitation.hidden = true;
      updateSaveButton();
      const backing = storage.changedWhilePending(bookmarkKey(record));
      if (backing) {
        showBookmarkConflict(readBookmark(backing.value, record.documentId, record.quote ? undefined : record.anchor, record.quote?.id), true);
        bookmarkStatus.textContent = 'A different version was saved in browser storage. Your session-only note and any draft remain here; review the saved version before choosing which to keep.';
      } else if (!draft && saved && storage.hasPending(bookmarkKey(record))) {
        bookmarkStatus.textContent = 'Saved for this visit. Choose Retry saving to try browser storage again, or export a backup before leaving.';
      }
      refreshPassageBookmarkChoice();
      if (focus) {
        bookmarks.body.scrollTop = 0;
        bookmarkName.focus({ preventScroll: true });
      }
    }

    function previewText(text) {
      return text.length <= 160 ? text : text.slice(0, 160).replace(/\s+\S*$/, '') + '…';
    }

    function passageForBookmark(record) {
      return record.quote ? savedQuotePassage(record) : passageById.get(record.anchor) || {
        documentId: record.documentId, anchor: record.anchor, section: record.section, text: record.excerpt
      };
    }

    function refreshPassageBookmarkChoice() {
      passageBookmarks.hidden = !activeBookmarkPassage;
      if (!activeBookmarkPassage) return;
      const records = passageBookmarkIndex.get(activeBookmarkPassage) || [];
      const current = currentBookmark();
      const selected = current && records.find(record => bookmarkKey(record) === bookmarkKey(current));
      const options = document.createDocumentFragment();
      if (!selected) {
        const empty = element('option', '', records.length ? 'Choose a saved entry' : 'No saved entries remain');
        empty.value = '';
        empty.disabled = true;
        options.append(empty);
      }
      for (const record of records) {
        const text = record.name || previewText(record.quote ? quoteText(record.quote) : record.excerpt) || record.anchor;
        const option = element('option', '', (record.quote ? 'Quotation · ' : 'Passage · ') + text);
        option.value = bookmarkKey(record);
        options.append(option);
      }
      passageBookmarkChoice.replaceChildren(options);
      passageBookmarkChoice.value = selected ? bookmarkKey(selected) : '';
      passageBookmarkChoice.disabled = !records.length;
      passageBookmarksStatus.textContent = records.length
        ? records.length + (records.length === 1 ? ' saved entry touches' : ' saved entries touch') + ' this passage. Choose one to read or edit its notes.'
        : 'No saved entries remain for this passage. Your current editor is still available.';
      passageBookmarkRead.hidden = !selected;
      if (selected) {
        const url = new URL(window.location.href);
        url.hash = encodeURIComponent(selected.anchor);
        if (selected.quote) url.searchParams.set('quote', sharedSelector(selected.quote.parts));
        else url.searchParams.delete('quote');
        passageBookmarkRead.href = url.search + url.hash;
        passageBookmarkRead.textContent = selected.quote ? 'Read quotation' : 'Read passage';
      } else passageBookmarkRead.removeAttribute('href');
    }

    function clearPassageBookmarkChoice() {
      activeBookmarkPassage = null;
      passageBookmarks.hidden = true;
    }

    passageBookmarkChoice.addEventListener('change', () => {
      const record = (passageBookmarkIndex.get(activeBookmarkPassage) || [])
        .find(record => bookmarkKey(record) === passageBookmarkChoice.value);
      if (record) chooseBookmark(passageForBookmark(record));
    });
    passageBookmarkRead.addEventListener('click', event => {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const record = (passageBookmarkIndex.get(activeBookmarkPassage) || [])
        .find(record => bookmarkKey(record) === passageBookmarkChoice.value);
      if (!record) return;
      event.preventDefault();
      if (record.quote) openQuotation(record, bookmarks.dialog, sharedSelector(record.quote.parts));
      else navigateTo(passageById.get(record.anchor)?.node, bookmarks.dialog);
    });

    function refreshPassageBookmarks(records = collectBookmarks(storage)) {
      passageBookmarkIndex = indexPassageBookmarks(records, documentId);
      for (const [anchor, marker] of passageBookmarkMarkers) {
        if (passageBookmarkIndex.has(anchor)) continue;
        if (dialogs.get(bookmarks.dialog).trigger === marker.button) {
          dialogs.get(bookmarks.dialog).trigger = bookmarkToggle;
        }
        marker.container.remove();
        passageBookmarkMarkers.delete(anchor);
      }
      for (const [anchor, entries] of passageBookmarkIndex) {
        const passage = passageById.get(anchor);
        if (!passage) continue;
        let marker = passageBookmarkMarkers.get(anchor);
        if (!marker) {
          const container = element('div', 'reader-saved-passage');
          container.setAttribute('data-reader-exclude', '');
          const control = button('');
          control.dataset.readerSavedPassage = anchor;
          control.setAttribute('aria-haspopup', 'dialog');
          control.setAttribute('aria-controls', bookmarks.dialog.id);
          control.setAttribute('aria-expanded', 'false');
          control.addEventListener('click', () => {
            refreshPassageBookmarks();
            const saved = passageBookmarkIndex.get(anchor);
            if (!saved?.length) { announce('No saved entries remain for this passage.'); return; }
            activeBookmarkPassage = anchor;
            chooseBookmark(passageForBookmark(saved[0]));
            refreshBookmarkList();
            // showModal may restore focus and scroll from the last notebook
            // visit. Reveal this passage's chooser after that native behavior.
            if (openDialog(bookmarks.dialog, control, passageBookmarkChoice)) bookmarks.body.scrollTop = 0;
          });
          container.append(control);
          // Keep ordinary paragraphs and headings byte-for-byte unchanged. A
          // list, table or definition only permits specific sibling elements;
          // its excluded control instead lives inside that reading block.
          if (['LI', 'TD', 'TH', 'DT', 'DD', 'FIGCAPTION'].includes(passage.node.tagName)) {
            container.classList.add('reader-saved-passage-contained');
            passage.node.append(container);
          } else passage.node.after(container);
          marker = { container, button: control };
          passageBookmarkMarkers.set(anchor, marker);
        }
        const label = entries.length + (entries.length === 1 ? ' saved entry' : ' saved entries');
        marker.button.textContent = label;
        marker.button.setAttribute('aria-label', 'Open ' + label + ' for this passage');
      }
      refreshPassageBookmarkChoice();
    }
    function appendNotebookPreview(node, text) {
      const ranges = notebookExpression.terms.length ?
        findQueryRanges(text, { ...notebookExpression, mode: 'any' }, undefined, 24) : [];
      if (!ranges.length) { node.textContent = previewText(text); return; }
      for (const part of makeExcerptParts(text, ranges, 65)) {
        node.append(part.match ? element('mark', '', part.text) : document.createTextNode(part.text));
      }
    }
    function refreshBookmarkList({ reindex = true, reset = false } = {}) {
      if (reset) notebookLimit = notebookPageSize;
      if (reindex) {
        const records = collectBookmarks(storage);
        notebookIndex = indexNotebook(records, record => record.documentId === documentId ? passageById.get(record.anchor) : null);
        refreshPassageBookmarks(records);
      }
      const result = queryNotebook(notebookIndex, {
        query: notebookQuery.value, scope: bookmarkScope.value, documentId,
        kind: notebookKind.value, notes: notebookNotes.value, sort: notebookSort.value
      });
      notebookMatches = result.matches;
      notebookExpression = result.expression;
      const visible = notebookMatches.slice(0, notebookLimit);
      const fragment = document.createDocumentFragment();
      const quoteSnapshot = visible.some(entry => entry.record.quote && entry.record.documentId === documentId) ? quotationBlocks(reader, blockSelector) : null;
      for (const entry of visible) {
        const { record } = entry;
        const key = bookmarkKey(record);
        const passage = record.documentId === documentId ? passageById.get(record.anchor) : null;
        const { excerpt, section } = entry;
        const item = element('li');
        const details = element('div', 'reader-bookmark-details');
        const link = element('a', 'reader-search-result');
        const sameDocument = record.documentId === documentId;
        const selector = record.quote && sharedSelector(record.quote.parts);
        if (selector) {
          const url = new URL(sameDocument ? window.location.href : notebookDocuments[record.documentId].path, window.location.href);
          url.searchParams.set('quote', selector);
          url.hash = encodeURIComponent(record.anchor);
          link.href = (sameDocument ? '' : notebookDocuments[record.documentId].path) + url.search + url.hash;
        } else {
          link.href = (sameDocument ? '' : notebookDocuments[record.documentId].path) + '#' + encodeURIComponent(record.anchor);
        }
        const context = element('span', 'reader-result-context');
        const snippet = element('span', 'reader-result-snippet');
        appendNotebookPreview(context, record.name || section || 'Passage');
        appendNotebookPreview(snippet, excerpt || 'Saved passage');
        link.append(context, snippet);
        if (bookmarkScope.value === 'edition' || record.documentId !== documentId) link.prepend(element('span', 'reader-bookmark-document', notebookDocuments[record.documentId].label));
        if (record.quote) link.prepend(element('span', 'reader-bookmark-kind', 'Saved quotation'));
        link.addEventListener('click', (event) => {
          if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          if (record.documentId !== documentId) return;
          event.preventDefault();
          if (record.quote) {
            if (!openQuotation(record, bookmarks.dialog, selector)) {
              clearPassageBookmarkChoice();
              chooseBookmark(savedQuotePassage(record), true);
            }
          }
          else if (passage) navigateTo(passage.node, bookmarks.dialog);
          else bookmarkStatus.textContent = 'This saved anchor is no longer in this edition. Your notes remain available to edit or export.';
        });
        details.append(link);
        if (record.note.trim()) {
          const note = element('p', 'reader-bookmark-saved-note');
          appendNotebookPreview(note, record.note);
          details.append(note);
        }
        if (record.documentId === documentId && record.quote && !quotationRanges(reader, record.quote, blockSelector, quoteSnapshot)) {
          details.append(element('p', 'reader-status', quoteUnavailable() + ' Open this entry to check for a current match.'));
        } else if (record.documentId === documentId && !record.quote && !passage) details.append(element('p', 'reader-status', 'Passage unavailable in this edition; saved notes retained.'));
        const controls = element('div', 'reader-bookmark-controls');
        const edit = button('Edit');
        edit.setAttribute('aria-label', `Edit bookmark: ${record.name || previewText(excerpt) || record.anchor}`);
        edit.addEventListener('click', () => {
          clearPassageBookmarkChoice();
          chooseBookmark(record.quote ? savedQuotePassage(record) : passage || {
            documentId: record.documentId, anchor: record.anchor, section, text: excerpt
          }, true);
        });
        const remove = button('Remove');
        remove.setAttribute('aria-label', `Remove bookmark: ${record.name || previewText(excerpt) || record.anchor}`);
        remove.addEventListener('click', async () => {
          if (pendingBookmarks.has(key)) return;
          const next = item.nextElementSibling || item.previousElementSibling;
          const nextHref = next?.querySelector('a')?.getAttribute('href');
          const removedDraft = bookmarkDrafts.get(key);
          pendingBookmarks.add(key);
          updateSaveButton();
          try {
            const persisted = await mutateNotebook(() => removeBookmark(storage, record));
            const draft = bookmarkDrafts.get(key);
            if (draft === removedDraft) bookmarkDrafts.delete(key);
            else if (draft) bookmarkDrafts.set(key, { ...draft, base: null });
            if (currentBookmark() && bookmarkKey(currentBookmark()) === key) {
              bookmarkBase = null;
              clearBookmarkConflict();
              if (!bookmarkDrafts.has(key)) {
                bookmarkName.value = '';
                bookmarkNote.value = '';
              }
            }
            refreshBookmarkList();
            const nextLink = [...bookmarkList.querySelectorAll('a')].find(other => other.getAttribute('href') === nextHref);
            if (bookmarks.dialog.open) (nextLink || bookmarkName).focus();
            bookmarkStatus.textContent = persisted ? 'Bookmark removed.' : 'Bookmark removed for this visit. Browser storage is unavailable.';
            if (bookmarkDrafts.has(key)) bookmarkStatus.textContent += ' Your newer unsaved edits are still here.';
          } catch (error) {
            refreshBookmarkList();
            if (error.code === 'bookmark-conflict' && error.fromBackingStore) {
              // Preserve quotation identity while exposing its durable alternative.
              chooseBookmark(record.quote ? savedQuotePassage(record) :
                passage || { documentId: record.documentId, anchor: record.anchor, section, text: excerpt }, true);
              showBookmarkConflict(error.saved, true);
            }
            bookmarkStatus.textContent = error.code === 'bookmark-conflict' ?
              'This bookmark changed before it could be removed. It was not removed; review the latest saved version before trying again.' :
              'Could not remove this bookmark. Your saved notes and drafts are still here.';
          } finally {
            pendingBookmarks.delete(key);
            updateSaveButton();
          }
        });
        controls.append(edit, remove);
        item.append(details, controls);
        fragment.append(item);
      }
      if (!fragment.childElementCount) fragment.append(element('li', 'reader-status', result.scopedCount ?
        'No entries match these filters. Try different words or clear the notebook filters.' : 'No saved passages yet.'));
      bookmarkList.replaceChildren(fragment);
      notebookCount.textContent = notebookMatches.length + ' matching ' + (notebookMatches.length === 1 ? 'entry' : 'entries') +
        ' out of ' + result.scopedCount + ' saved. Showing ' + visible.length + '.';
      notebookMore.hidden = visible.length >= notebookMatches.length;
      exportMatching.disabled = exportingNotebook || !notebookMatches.length;
      updateSaveButton();
    }
    function updateSaveButton() {
      const record = currentBookmark();
      if (!record) return;
      const previous = storedBookmark(storage, record);
      const key = bookmarkKey(record);
      const pending = pendingBookmarks.has(key);
      const unchanged = !!previous && previous.name === record.name && previous.note === record.note;
      const retry = unchanged && storage.hasPending(key);
      saveRecovery.disabled = pending || !unchanged || !recoveryCandidate || !sameBookmarkVersion(previous, bookmarkBase) ||
        !!storage.changedWhilePending(key);
      bookmarkSave.disabled = pending || (unchanged && !retry);
      bookmarkSave.textContent = pending ? 'Saving…' : retry ? 'Retry saving' :
        !previous ? record.quote ? 'Save quotation' : 'Save passage' :
        unchanged ? 'Saved' : previous.note === record.note ? 'Update name' : 'Update notes';
      replaceSavedBookmark.disabled = pending;
      useSavedBookmark.disabled = pending;
    }
    for (const input of [bookmarkName, bookmarkNote]) input.addEventListener('input', () => {
      const record = currentBookmark();
      const key = bookmarkKey(record);
      const previous = storedBookmark(storage, record);
      const unchanged = !!previous && previous.name === record.name && previous.note === record.note;
      updateSaveButton();
      if (!pendingBookmarks.has(key) && unchanged) {
        bookmarkBase = previous;
        bookmarkDrafts.delete(key);
        const backing = storage.changedWhilePending(key);
        if (backing) {
          showBookmarkConflict(readBookmark(backing.value, record.documentId, record.quote ? undefined : record.anchor, record.quote?.id), true);
          bookmarkStatus.textContent = 'A different version was saved in browser storage. Your session-only note remains here; review the saved version before choosing which to keep.';
        } else {
          clearBookmarkConflict();
          bookmarkStatus.textContent = storage.hasPending(key) ?
            'Saved for this visit. Choose Retry saving to try browser storage again, or export a backup before leaving.' :
            'Your saved passage is up to date.';
        }
      } else {
        bookmarkDrafts.set(key, { name: bookmarkName.value, note: bookmarkNote.value, base: bookmarkBase });
        bookmarkStatus.textContent = pendingBookmarks.has(key) ?
          'Saving the submitted version. Your current edits will remain available.' :
          'Unsaved changes. Choose ' + bookmarkSave.textContent + ' to keep your notes.';
      }
    });
    bookmarkScope.addEventListener('change', () => {
      notebookScopeChosen = true;
      refreshBookmarkList({ reindex: false, reset: true });
    });
    notebookQuery.addEventListener('input', () => refreshBookmarkList({ reindex: false, reset: true }));
    for (const control of [notebookKind, notebookNotes, notebookSort]) {
      control.addEventListener('change', () => refreshBookmarkList({ reindex: false, reset: true }));
    }
    notebookClear.addEventListener('click', () => {
      notebookQuery.value = '';
      bookmarkScope.value = 'edition';
      notebookScopeChosen = true;
      notebookKind.value = notebookNotes.value = 'all';
      notebookSort.value = 'recent';
      refreshBookmarkList({ reindex: false, reset: true });
      notebookQuery.focus();
    });
    notebookMore.addEventListener('click', () => {
      const previousLimit = notebookLimit;
      notebookLimit += notebookPageSize;
      refreshBookmarkList({ reindex: false });
      if (notebookMore.hidden) bookmarkList.querySelectorAll('a')[previousLimit]?.focus();
    });
    const notebookBrowse = button('Notebook', 'readerNotebookToggle');
    notebookBrowse.title = 'Browse your saved passages, quotations, and notes';
    notebookBrowse.setAttribute('aria-haspopup', 'dialog');
    notebookBrowse.setAttribute('aria-controls', bookmarks.dialog.id);
    notebookBrowse.setAttribute('aria-expanded', 'false');
    sessionTools.append(notebookBrowse);
    notebookBrowse.addEventListener('click', () => {
      clearPassageBookmarkChoice();
      if (!currentPassage) {
        const passage = visibleLinkedPassage() || nearestPassage(passages, probeOffset());
        if (passage) chooseBookmark(passage);
      }
      if (!notebookScopeChosen) bookmarkScope.value = 'edition';
      notebookScopeChosen = true;
      refreshBookmarkList();
      openDialog(bookmarks.dialog, notebookBrowse, notebookQuery);
      requestAnimationFrame(() => {
        if (!bookmarks.dialog.open || document.activeElement !== notebookQuery) return;
        bookmarks.body.scrollTop += notebookControls.getBoundingClientRect().top - bookmarks.body.getBoundingClientRect().top - 12;
      });
    });
    async function saveCurrentBookmark(expected = bookmarkBase) {
      const record = currentBookmark();
      if (!record) return;
      const key = bookmarkKey(record);
      if (pendingBookmarks.has(key)) return;
      // Preserve even an unnamed new bookmark while waiting for another tab's lock.
      bookmarkBase = expected;
      bookmarkDrafts.set(key, { name: bookmarkName.value, note: bookmarkNote.value, base: expected });
      pendingBookmarks.add(key);
      updateSaveButton();
      try {
        const { persisted, saved } = await mutateNotebook(() => {
          const persisted = saveBookmark(storage, record, expected);
          return { persisted, saved: readBookmark(storage.get(key), record.documentId, record.anchor, record.quote?.id) };
        });
        const draft = bookmarkDrafts.get(key);
        if (draft && draft.name.trim() === record.name && draft.note === record.note) bookmarkDrafts.delete(key);
        else if (draft) bookmarkDrafts.set(key, { ...draft, base: saved });
        const current = currentBookmark();
        if (current && bookmarkKey(current) === key) {
          bookmarkBase = saved;
          clearBookmarkConflict();
          bookmarkStatus.textContent = persisted ? 'Bookmark saved in this browser.' :
            'Saved for this visit. Browser storage is unavailable; export a backup before leaving.';
          if (bookmarkDrafts.has(key)) bookmarkStatus.textContent += ' Your newer unsaved edits are still here.';
          else if (bookmarks.dialog.open) bookmarkName.focus();
        }
        refreshBookmarkList();
      } catch (error) {
        const current = currentBookmark();
        if (current && bookmarkKey(current) === key) {
          bookmarkStatus.textContent = error.message || 'Could not save this passage. Your draft is still here.';
          if (error.code === 'bookmark-conflict') showBookmarkConflict(error.saved, error.fromBackingStore);
          if (bookmarks.dialog.open) bookmarkNote.focus();
        } else {
          announce('Could not save the previous passage. Its unsaved draft is still available in Bookmarks.');
        }
      } finally {
        pendingBookmarks.delete(key);
        updateSaveButton();
      }
    }
    bookmarkSave.addEventListener('click', () => { void saveCurrentBookmark(); });
    replaceSavedBookmark.addEventListener('click', () => {
      const record = currentBookmark();
      if (!record || !bookmarkConflict || bookmarkConflict.key !== bookmarkKey(record)) return;
      // Compare against the version actually displayed in the conflict panel, too.
      void saveCurrentBookmark(bookmarkConflict.saved);
    });
    useSavedBookmark.addEventListener('click', () => {
      const record = currentBookmark();
      if (!record || !bookmarkConflict || bookmarkConflict.key !== bookmarkKey(record)) return;
      if (bookmarkConflict.fromBackingStore && !storage.useStored(bookmarkKey(record))) {
        bookmarkStatus.textContent = 'Browser storage is unavailable. Your draft and session-only note are still here; export a backup before leaving.';
        return;
      }
      bookmarkDrafts.delete(bookmarkKey(record));
      chooseBookmark(currentPassage, true);
      refreshBookmarkList();
      bookmarkStatus.textContent = 'Loaded the latest saved version. Your previous draft was discarded.';
    });
    bookmarkName.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        bookmarkSave.click();
      }
    });
    copyLink.addEventListener('click', async () => {
      const record = currentBookmark();
      const url = new URL(sharePath(record), window.location.href);
      try {
        await navigator.clipboard.writeText(url.href);
        bookmarkStatus.textContent = record.quote ? 'Quotation link copied.' : 'Passage link copied.';
      } catch (_) {
        if (!bookmarks.dialog.open) return;
        manualLink.value = url.href;
        manualLink.hidden = false;
        manualLink.focus();
        manualLink.select();
        bookmarkStatus.textContent = record.quote ? 'Copy the selected quotation link.' : 'Copy the selected passage link.';
      }
    });
    copyCitation.addEventListener('click', async () => {
      const record = currentBookmark();
      if (!record) return;
      const stillCurrent = () => {
        const current = currentBookmark();
        return bookmarks.dialog.open && current && bookmarkKey(current) === bookmarkKey(record) &&
          sameQuotation(current.quote, record.quote);
      };
      copyCitation.disabled = true;
      manualCitation.hidden = true;
      bookmarkStatus.textContent = 'Preparing citation…';
      try {
        const citations = await notebookCitations([record]);
        if (!stillCurrent()) return;
        const text = citationText(record, citations.get(bookmarkKey(record)));
        try {
          await navigator.clipboard.writeText(text);
          if (stillCurrent()) bookmarkStatus.textContent = 'Citation copied.';
        } catch (_) {
          if (!stillCurrent()) return;
          manualCitation.value = text;
          manualCitation.hidden = false;
          manualCitation.focus();
          manualCitation.select();
          bookmarkStatus.textContent = 'Copy the selected citation.';
        }
      } finally {
        copyCitation.disabled = !currentPassage;
      }
    });
    function selectedPassage() {
      const selection = window.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) return null;
      if (matchesFallbackSelection(selection)) return savedQuotePassage(fallbackQuotation.record);
      try {
        // getRangeAt is in document order, including a backwards drag selection.
        const parts = captureQuotation(reader, selection.getRangeAt(0), blockSelector);
        if (!parts) return null;
        const signature = JSON.stringify(parts);
        const existing = collectBookmarks(storage).find(record => record.documentId === documentId &&
          record.quote && JSON.stringify(record.quote.parts) === signature);
        const quote = existing?.quote || { id: quotationId(), parts };
        const first = passageById.get(parts[0].anchor);
        return { documentId, anchor: parts[0].anchor, section: first?.section || '', text: quoteText(quote), quote };
      } catch (error) {
        return { error: error.message || 'Could not capture this quotation. Select a shorter passage and try again.' };
      }
    }
    function visibleLinkedPassage() {
      if (!bookmarkFragment) return null;
      const target = hashTarget(bookmarkFragment);
      if (!target) return null;
      // An explicit destination stays selected until reading scroll intent
      // clears bookmarkFragment. Header resizing, native dialog restoration,
      // and newly inserted notebook controls can move the heading behind the
      // header without the reader having chosen a different passage.
      const quoteId = new URLSearchParams(window.location.search).get('quote');
      if (quoteId?.startsWith('v1.')) {
        const shared = sharedBookmark(quoteId, target);
        if (shared) return savedQuotePassage(shared);
      }
      const quoted = quoteId && collectBookmarks(storage).find(record => record.documentId === documentId &&
        record.anchor === target.id && record.quote?.id === quoteId);
      return quoted ? savedQuotePassage(quoted) : passages.find((passage) => passage.node === target);
    }
    // Some browsers collapse a text selection when a toolbar button takes focus.
    let pointerSelection;
    bookmarkToggle.addEventListener('pointerdown', () => { pointerSelection = selectedPassage(); });
    bookmarkToggle.addEventListener('click', (event) => {
      clearPassageBookmarkChoice();
      const passage = (event.detail && pointerSelection) || selectedPassage() ||
        visibleLinkedPassage() || nearestPassage(passages, probeOffset());
      pointerSelection = null;
      if (!passage) return;
      if (passage.error) {
        clearBookmarkConflict();
        currentPassage = null;
        bookmarkSection.textContent = 'Quotation not saved';
        bookmarkScan.hidden = true;
        showQuoteRecovery(null, null);
        bookmarkExcerpt.textContent = '';
        bookmarkExcerpt.classList.remove('reader-bookmark-quotation');
        bookmarkName.value = bookmarkNote.value = '';
        bookmarkSave.disabled = copyLink.disabled = copyCitation.disabled = bookmarkName.disabled = bookmarkNote.disabled = true;
        manualLink.hidden = manualCitation.hidden = true;
        refreshBookmarkList();
        openDialog(bookmarks.dialog, bookmarkToggle, bookmarkScope);
        bookmarkStatus.textContent = passage.error;
        return;
      }
      copyLink.disabled = false;
      chooseBookmark(passage);
      refreshBookmarkList();
      openDialog(bookmarks.dialog, bookmarkToggle, bookmarkName);
    });

    function exportRecords(enrich = false) {
      return collectBookmarks(storage).map(record => {
        const passage = !record.quote && enrich && record.documentId === documentId && passageById.get(record.anchor);
        return passage ? { ...record,
          section: record.section || passage.section.slice(0, 500),
          excerpt: record.excerpt || passage.text.slice(0, 1000) } : record;
      });
    }
    function downloadNotebook(contents, filename, type) {
      const url = URL.createObjectURL(new Blob([contents], { type }));
      const link = element('a');
      link.href = url;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
    async function notebookCitations(records) {
      const thesis = records.filter(record => record.documentId === 'thesis');
      const citations = new Map();
      if (!thesis.length) return citations;
      try {
        let sourceDocument = document;
        if (documentId !== 'thesis') {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 8000);
          try {
            const response = await fetch(new URL(notebookDocuments.thesis.path, window.location.href), { signal: controller.signal });
            if (!response.ok) throw new Error('Thesis unavailable');
            sourceDocument = new DOMParser().parseFromString(await response.text(), 'text/html');
          } finally {
            clearTimeout(timer);
          }
        }
        const sourceReader = sourceDocument.getElementById('reader');
        const evidence = JSON.parse(sourceDocument.getElementById('reader-scan-evidence')?.textContent || 'null');
        if (!sourceReader || !evidence) throw new Error('Scan evidence unavailable');
        const snapshot = quotationBlocks(sourceReader, blockSelector);
        const lookup = scanSourceLookup(sourceReader, blockSelector, snapshot);
        for (const record of thesis) {
          const verified = record.quote && quotationRanges(sourceReader, record.quote, blockSelector, snapshot);
          citations.set(bookmarkKey(record), scanCitation(record, evidence, lookup, verified));
        }
      } catch (_) {
        for (const record of thesis) citations.set(bookmarkKey(record), { state: 'unavailable', exact: false, pages: [] });
      }
      return citations;
    }

    let exportingNotebook = false;
    async function exportNotebook(markdown, matching = false) {
      if (exportingNotebook) return;
      if (matching) refreshBookmarkList();
      const records = matching ? notebookMatches.map(({ record, section, excerpt }) => record.quote ? record :
        { ...record, section, excerpt }) : exportRecords(markdown);
      if (!records.length) { notebookStatus.textContent = 'Save a passage first, then export your notebook.'; return; }
      const hadUnsavedEdits = bookmarkDrafts.size > 0;
      exportingNotebook = true;
      exportBackup.disabled = exportMarkdown.disabled = exportMatching.disabled = true;
      notebookStatus.textContent = 'Preparing notebook export…';
      try {
        const citations = markdown ? await notebookCitations(records) : new Map();
        const contents = markdown ? notebookMarkdown(records, citations) : serializeNotebook(records);
        const filename = matching ? 'kissinger-notebook-selection.md' : 'kissinger-reading-notebook.' + (markdown ? 'md' : 'json');
        downloadNotebook(contents, filename, markdown ? 'text/markdown;charset=utf-8' : 'application/json');
        notebookStatus.textContent = records.length + (matching ? ' matching ' : ' saved ') +
          (matching ? records.length === 1 ? 'entry' : 'entries' : records.length === 1 ? 'passage' : 'passages') + ' exported.' +
          (hadUnsavedEdits || bookmarkDrafts.size ? ' Unsaved edits are not included; save them and export again.' : '');
        if ([...citations.values()].some(citation => citation.state === 'unavailable')) {
          notebookStatus.textContent += ' Scan evidence could not be loaded. The export includes your saved text and passage links.';
        }
        announce(notebookStatus.textContent);
      } catch (error) {
        notebookStatus.textContent = error.message;
      } finally {
        exportingNotebook = false;
        exportBackup.disabled = exportMarkdown.disabled = false;
        exportMatching.disabled = !notebookMatches.length;
      }
    }
    exportBackup.addEventListener('click', () => { void exportNotebook(false); });
    exportMarkdown.addEventListener('click', () => { void exportNotebook(true); });
    exportMatching.addEventListener('click', () => { void exportNotebook(true, true); });
    importBackup.addEventListener('click', () => importFile.click());
    importFile.addEventListener('change', async () => {
      const file = importFile.files?.[0];
      importFile.value = '';
      if (!file) return;
      importBackup.disabled = true;
      try {
        if (file.size > notebookMaxBytes) throw new Error('Choose a notebook backup smaller than 5 MB.');
        const records = parseNotebook(await file.text());
        const { imported, kept, persistent, conflicts } = await mutateNotebook(() => mergeNotebook(storage, records));
        refreshBookmarkList();
        // Preserve a draft being edited while refreshing a saved passage changed by import.
        if (currentPassage) chooseBookmark(currentPassage);
        notebookStatus.textContent = `${imported} imported; ${kept} existing or newer ${kept === 1 ? 'passage' : 'passages'} kept.` +
          (persistent ? '' : conflicts ? ' Session-only notes remain; export a backup before leaving.' :
            ' Browser storage is unavailable. Imported notes last for this visit; export a backup before leaving.') +
          (conflicts ? ' ' + conflicts + ' conflicting session-only and browser saves were kept. Edit each entry to choose a version before importing again.' : '') +
          (records.some(record => record.documentId !== documentId) ? ' Choose All three documents to see every imported passage.' : '');
      } catch (error) {
        notebookStatus.textContent = error.message || 'Could not read this backup. No bookmarks were changed.';
      } finally {
        importBackup.disabled = false;
      }
    });
    function sharedBookmark(selector, target) {
      if (!target || !reader.contains(target)) return null;
      // A saved entry remains identifiable even when the edition has changed.
      // openQuotation still verifies its original text before highlighting it;
      // recognizing its public selector must never rebind it to new wording.
      const existing = collectBookmarks(storage).find(record => record.documentId === documentId &&
        record.anchor === target.id && record.quote && sharedSelector(record.quote.parts) === selector);
      if (existing) return existing;
      const quote = readSharedQuotation(reader, selector, target.id, blockSelector);
      if (!quote) return null;
      return { documentId, anchor: target.id, section: passageById.get(target.id)?.section || '', quote, fromSharedLink: true };
    }

    function restoreLinkedQuotation() {
      clearQuotationHighlight();
      const id = new URLSearchParams(window.location.search).get('quote');
      if (!id) return;
      if (id.startsWith('v1.')) {
        const shared = sharedBookmark(id, hashTarget(window.location.hash));
        if (shared) return openQuotation(shared, null, id, true);
        announce('The shared quotation could not be verified in this edition.');
        return;
      }
      const record = collectBookmarks(storage).find(entry => entry.documentId === documentId && entry.quote?.id === id);
      if (!record) { announce('This quotation is not saved in this browser. The link still opens its original passage.'); return; }
      if (hashTarget(window.location.hash)?.id !== record.anchor) return;
      return openQuotation(record, null, null, true);
    }
    const linkedQuotationRestored = restoreLinkedQuotation();
    window.addEventListener('popstate', restoreLinkedQuotation);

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
          // Resuming is a deliberate change of reading place even though it
          // does not emit a wheel/key scroll or a fragment navigation event.
          bookmarkFragment = '';
          clearQuotationHighlight();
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
      if (target && reader.contains(target)) {
        if (new URLSearchParams(window.location.search).has('quote')) {
          event.preventDefault();
          navigateTo(target);
        } else { maySavePosition = true; scheduleSave(); }
      }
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
      // A pasted result URL can navigate within this document while the
      // search dialog is still open. Reveal the requested passage.
      if (search.dialog.open) {
        const target = hashTarget(bookmarkFragment);
        if (target && reader.contains(target)) {
          closeDialog(search.dialog, false);
          if (!new URLSearchParams(window.location.search).has('quote')) {
            navigateTo(target, null, { restore: true });
            readingFindNavigation?.select(target.id, { scroll: true });
          }
        }
      }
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
        if (bookmarks.dialog.open) {
          refreshBookmarkList();
          const record = currentBookmark();
          if (record && (event.key === null || event.key === bookmarkKey(record))) {
            if (bookmarkDrafts.has(bookmarkKey(record))) {
              bookmarkStatus.textContent = 'This passage changed in another tab. Your unsaved edits are still here; review the saved note below before updating.';
            } else {
              chooseBookmark(currentPassage);
            }
          }
        } else refreshPassageBookmarks();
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
    refreshPassageBookmarks();
    const syncHeaderOffset = () => root.style.setProperty('--reader-header-offset', `${header.offsetHeight + 16}px`);
    syncHeaderOffset();
    if ('ResizeObserver' in window) new ResizeObserver(syncHeaderOffset).observe(header);
    if (globalThis.ReaderFind && globalThis.ReaderFindNavigation) {
      readingFindNavigation = globalThis.ReaderFindNavigation.createNavigation({
        document, reader, header, searchInput, searchButton, searchDialog: search.dialog,
        runSearch: options => runSearch(options?.writeHistory !== false),
        restoreSearch, navigateTo: target => navigateToSearch(target), focusPassage,
        openResults: trigger => { runSearch(); openDialog(search.dialog, trigger, searchInput); }
      });
      readingFindNavigation.setMatches(searchInput.value, searchMatches, { writeHistory: false,
        matchMode: searchMode.value, searchScope: cleanSearchScope(searchScope.value) });
      if (incomingQuery && window.location.hash && !linkedQuotationRestored) {
        const target = hashTarget(window.location.hash);
        if (target && reader.contains(target)) readingFindNavigation.select(target.id, { scroll: true });
      }
    }
    // Incoming links and the reader's choice to resume take precedence over stored
    // state. Search links additionally reveal their matching words within the block.
    updateProgress();
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { normalizeText, createStorage, readPreferences, readPosition, findLiteralRange, makeExcerpt,
      notebookFormat, notebookMaxBytes, notebookMaxEntries, utf8ByteLength, serializeNotebook,
      indexNotebook, queryNotebook, indexPassageBookmarks,
      quoteMaxCharacters, quoteMaxParts, validQuote, quoteText, bookmarkKey, storedBookmark, resolveQuoteParts,
      captureQuotation, quotationBlocks, quotationRanges, suggestQuotation, scanMatchesForSelection, sameQuotation, sharedSelector, readSharedQuotation, comparisonPath,
      nextBookmarkTimestamp, sameBookmarkVersion, saveBookmark, removeBookmark, withNotebookLock,
      readBookmark, writeBookmark, collectBookmarks, parseNotebook, mergeNotebook, notebookMarkdown, scanCitation, citationText };
  } else if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => initialize(document), { once: true });
  } else {
    initialize(document);
  }
})();
