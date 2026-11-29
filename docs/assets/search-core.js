/* Literal search shared by the edition, readers, and study map. No network or DOM required. */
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

  const api = { normalizeText, prepareText, findLiteralRange, findAllLiteralRanges, makeExcerpt };
  globalThis.ReaderSearch = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})();
