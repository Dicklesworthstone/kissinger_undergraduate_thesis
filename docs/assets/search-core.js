/* Source-preserving search shared by the edition, readers, and study map. No network or DOM required. */
(() => {
  'use strict';

  const normalizeText = (value) => String(value ?? '').replace(/\s+/gu, ' ').trim();
  const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  const punctuation = new Map([
    ...Array.from('‘’‚‛ʼ＇', character => [character, "'"]),
    ...Array.from('“”„‟＂', character => [character, '"']),
    ...Array.from('‐‑‒–—―−﹘﹣－', character => [character, '-']),
  ]);

  function* segments(text) {
    if (segmenter) {
      for (const { segment, index } of segmenter.segment(text)) yield { segment, index };
    } else {
      // Combining marks stay with their base even on browsers without Segmenter.
      for (const match of text.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
        yield { segment: match[0], index: match.index };
      }
    }
  }

  function prepareText(value) {
    const text = String(value ?? '');
    const parts = [];
    const starts = [];
    const ends = [];
    for (const { segment, index } of segments(text)) {
      const end = index + segment.length;
      const canonical = segment.normalize('NFC').toLowerCase().normalize('NFC');
      for (const character of canonical) {
        // Discretionary hyphens are invisible formatting, not a word boundary.
        if (character === '\u00ad') continue;
        const folded = /\s/u.test(character) ? ' ' : (punctuation.get(character) || character);
        if (folded === ' ' && parts[parts.length - 1] === ' ') {
          ends[ends.length - 1] = end;
          continue;
        }
        parts.push(folded);
        // Search offsets use UTF-16, just like String#indexOf and DOM ranges.
        for (let unit = 0; unit < folded.length; unit++) {
          starts.push(index);
          ends.push(end);
        }
      }
    }
    return { text, folded: parts.join(''), starts, ends };
  }

  function preparedText(text, prepared) {
    return prepared && typeof prepared === 'object' && prepared.text === text
      ? prepared : prepareText(text);
  }

  function needleText(query) {
    return (query && typeof query === 'object' && typeof query.folded === 'string'
      ? query.folded : prepareText(query).folded).trim();
  }

  function findLiteralRange(text, query, prepared) {
    const needle = needleText(query);
    if (!needle) return null;
    const source = preparedText(text, prepared);
    const start = source.folded.indexOf(needle);
    return start < 0 ? null : {
      start: source.starts[start], end: source.ends[start + needle.length - 1],
    };
  }

  function findAllLiteralRanges(text, query, prepared, limit = 1000) {
    const needle = needleText(query);
    if (!needle || limit <= 0) return [];
    const source = preparedText(text, prepared);
    const ranges = [];
    let offset = 0;
    let start;
    while (ranges.length < limit && (start = source.folded.indexOf(needle, offset)) !== -1) {
      const range = { start: source.starts[start], end: source.ends[start + needle.length - 1] };
      const previous = ranges[ranges.length - 1];
      if (!previous || range.start >= previous.end) ranges.push(range);
      offset = start + needle.length;
    }
    return ranges;
  }

  function makeExcerpt(text, range, context = 90) {
    const start = Math.max(0, range.start - context);
    const end = Math.min(text.length, range.end + context);
    return {
      before: (start ? '…' : '') + text.slice(start, range.start),
      match: text.slice(range.start, range.end),
      after: text.slice(range.end, end) + (end < text.length ? '…' : ''),
    };
  }


  function normalizeMode(mode) {
    return mode === 'all' || mode === 'any' ? mode : 'phrase';
  }

  // Modes are explicit: quotation marks, operators, and punctuation remain literal.
  // Word modes split on whitespace and keep the same substring matching as phrase mode.
  function prepareQuery(value, mode = 'phrase') {
    const text = normalizeText(value);
    const normalizedMode = normalizeMode(mode);
    const folded = prepareText(text).folded.trim();
    return {
      text,
      mode: normalizedMode,
      terms: folded ? [...new Set(normalizedMode === 'phrase' ? [folded] : folded.split(' '))] : [],
    };
  }

  function findQueryRanges(text, query, prepared, limit = 1000) {
    const expression = query && Array.isArray(query.terms) ? query : prepareQuery(query);
    if (!expression.terms.length || limit <= 0) return [];
    const source = preparedText(text, prepared);
    const ranges = [];
    for (const term of expression.terms) {
      const matches = findAllLiteralRanges(text, { folded: term }, source, limit);
      if (expression.mode === 'all' && !matches.length) return [];
      ranges.push(...matches);
    }
    // A term may be contained in another term, or fold to the same source grapheme.
    // Merge only overlapping source ranges, never adjacent hits or gaps between words.
    ranges.sort((left, right) => left.start - right.start || left.end - right.end);
    const merged = [];
    for (const range of ranges) {
      const previous = merged[merged.length - 1];
      if (previous && range.start < previous.end) previous.end = Math.max(previous.end, range.end);
      else merged.push({ ...range });
    }
    return merged.slice(0, limit);
  }

  // Return bounded, source-preserving text/mark pieces around the first match.
  // Other matching terms in this window are highlighted separately; terms outside
  // the excerpt still contribute to whether the complete passage matches.
  function makeExcerptParts(text, ranges, context = 90) {
    if (!ranges.length) return [];
    const padding = Number.isFinite(context) ? Math.max(0, Math.min(120, Math.trunc(context))) : 90;
    // Match normalization can collapse arbitrarily long source whitespace. Keep
    // even those excerpts (and chains of overlapping matches) within 400 UTF-16
    // units, plus ellipses, rather than expanding to the entire matched range.
    const beforePair = index => index > 0 && index < text.length &&
      /[\uD800-\uDBFF]/u.test(text[index - 1]) && /[\uDC00-\uDFFF]/u.test(text[index]) ? index - 1 : index;
    const start = beforePair(Math.max(0, ranges[0].start - padding));
    const maximumEnd = beforePair(Math.min(text.length, start + 400));
    let end = beforePair(Math.min(maximumEnd, ranges[0].end + padding));
    const visible = [];
    for (const range of ranges) {
      if (range.start >= end) break;
      if (range.end <= start) continue;
      const clipped = { start: Math.max(start, range.start), end: Math.min(maximumEnd, range.end) };
      end = Math.max(end, clipped.end);
      visible.push(clipped);
    }
    const parts = [];
    if (start) parts.push({ text: '…', match: false });
    let offset = start;
    for (const range of visible) {
      if (range.start > offset) parts.push({ text: text.slice(offset, range.start), match: false });
      parts.push({ text: text.slice(range.start, range.end), match: true });
      offset = range.end;
    }
    if (offset < end) parts.push({ text: text.slice(offset, end), match: false });
    if (end < text.length) parts.push({ text: '…', match: false });
    return parts;
  }

  const api = { normalizeText, prepareText, findLiteralRange, findAllLiteralRanges, makeExcerpt,
    normalizeMode, prepareQuery, findQueryRanges, makeExcerptParts };
  globalThis.ReaderSearch = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})();
