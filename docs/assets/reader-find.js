/* Match the active reading passage without rewriting its inline markup. */
(() => {
  'use strict';
  const highlightName = 'reader-find-match';
  const blocks = 'h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,td,th,dt,dd,figcaption';
  const excluded = 'script,style,.footnote-ref,.footnote-backref,.source-note-meta,.related-reading,.outline-map-link,.section-source,.heading-permalink,[data-reader-exclude]';

  function matchPieces(passage, query, mode = 'phrase') {
    const search = globalThis.ReaderSearch;
    if (!passage?.ownerDocument || !search) return [];
    const nodes = [];
    let text = '';
    const walker = passage.ownerDocument.createTreeWalker(passage, 4 /* SHOW_TEXT */);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const parent = node.parentElement;
      if (!parent || parent.closest(excluded) || parent.closest(blocks) !== passage) continue;
      if (!node.data.length) continue;
      nodes.push({ node, start: text.length, end: text.length + node.data.length });
      text += node.data;
    }
    if (!text) return [];
    // Use the same expression as the result list: all-word queries must match
    // every term, while any-word queries paint all of their matching terms.
    // A prepared query owns its mode, as it does in ReaderSearch.findQueryRanges.
    const expression = query && Array.isArray(query.terms) ? query
      : search.prepareQuery
        ? search.prepareQuery(query && typeof query.folded === 'string' ? query.folded : query, mode)
        : query;
    const prepared = search.prepareText(text);
    const matches = search.findQueryRanges
      ? search.findQueryRanges(text, expression, prepared, Infinity)
      : search.findAllLiteralRanges(text, expression, prepared, Infinity);
    const result = [];
    let first = 0;
    for (const match of matches) {
      while (first < nodes.length && nodes[first].end <= match.start) first++;
      const pieces = [];
      for (let index = first; index < nodes.length && nodes[index].start < match.end; index++) {
        const entry = nodes[index];
        pieces.push({
          node: entry.node,
          start: Math.max(0, match.start - entry.start),
          end: Math.min(entry.node.data.length, match.end - entry.start),
        });
      }
      if (pieces.length) result.push(pieces);
    }
    return result;
  }

  function domRange(pieces) {
    const first = pieces[0];
    const last = pieces[pieces.length - 1];
    const range = first.node.ownerDocument.createRange();
    range.setStart(first.node, first.start);
    range.setEnd(last.node, last.end);
    return range;
  }

  // Whole-occurrence ranges are useful for navigation. A range crossing an
  // excluded reference can include it geometrically; highlighting below uses
  // separate text slices so reference numbers and editorial text stay unpainted.
  function rangesForPassage(passage, query, mode = 'phrase') {
    return matchPieces(passage, query, mode).map(domRange);
  }

  function createHighlighter(reader) {
    let marks = [];
    let activeHighlight = null;
    let registry = null;

    function clear() {
      if (activeHighlight && registry) {
        try {
          if (registry.get(highlightName) === activeHighlight) registry.delete(highlightName);
        } catch (_) { /* Highlight registries are optional browser enhancements. */ }
      }
      activeHighlight = null;
      registry = null;
      const parents = new Set();
      for (const mark of marks) {
        const parent = mark.parentNode;
        if (!parent) continue;
        parents.add(parent);
        while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
        parent.removeChild(mark);
      }
      marks = [];
      // Normalize only parents we changed, avoiding accumulated split text nodes
      // after repeated searches. Inline elements, IDs, and their listeners stay put.
      for (const parent of parents) parent.normalize();
    }

    function show(passage, query, mode = 'phrase') {
      clear();
      if (!reader?.contains(passage)) return null;
      const matches = matchPieces(passage, query, mode);
      if (!matches.length) return null;
      const doc = passage.ownerDocument;
      const view = doc.defaultView || globalThis;
      const available = view.CSS?.highlights;
      if (available && typeof view.Highlight === 'function') {
        try {
          const highlight = new view.Highlight();
          // Text-only ranges exclude intervening footnote references, while
          // still matching a phrase across emphasis, links, and whitespace.
          for (const pieces of matches) for (const piece of pieces) highlight.add(domRange([piece]));
          available.set(highlightName, highlight);
          activeHighlight = highlight;
          registry = available;
          return domRange(matches[0]);
        } catch (_) { /* Use the same text slices in browsers without this API. */ }
      }

      let firstMatch;
      // Work backwards so splitting a node never changes an earlier offset.
      for (let index = matches.length - 1; index >= 0; index--) {
        const marked = [];
        for (const piece of [...matches[index]].reverse()) {
          let node = piece.node;
          if (piece.end < node.data.length) node.splitText(piece.end);
          if (piece.start > 0) node = node.splitText(piece.start);
          const mark = doc.createElement('mark');
          mark.className = highlightName;
          node.parentNode.insertBefore(mark, node);
          mark.appendChild(node);
          marks.push(mark);
          marked.unshift({ node, start: 0, end: node.data.length });
        }
        if (index === 0) firstMatch = marked;
      }
      return domRange(firstMatch);
    }

    return { show, clear };
  }

  const api = { createHighlighter, rangesForPassage };
  globalThis.ReaderFind = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})();
