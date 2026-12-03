/* A portable collection of source-note identities; no source wording is saved. */
(() => {
  'use strict';
  const FORMAT = 'kissinger-source-collection';
  const VERSION = 1;
  const PREFIX = 'kissinger:source-collection:v1:';
  const MAX_RECORDS = 5000;
  const MAX_FILE_SIZE = 5 * 1024 * 1024;
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const byteLength = text => new TextEncoder().encode(text).length;
  const invalid = () => new Error('This is not a valid source collection. No collection entries were imported.');

  function validateNote(value) {
    if (!object(value) || typeof value.id !== 'string' || typeof value.label !== 'string' ||
        !value.label.trim() || value.label.length > 512 || /[\u0000-\u001f\u007f]/u.test(value.label)) throw invalid();
    let expected;
    try { expected = 'source-note-' + encodeURIComponent(value.label); }
    catch { throw invalid(); }
    // IDs are derived from exact original labels, not inferred from note wording.
    if (value.id !== expected) throw invalid();
    return { id: value.id, label: value.label };
  }

  function validateRecord(value) {
    const note = validateNote(value);
    if (value.version !== VERSION || typeof value.selected !== 'boolean' ||
        !Number.isSafeInteger(value.updatedAt) || value.updatedAt < 0 ||
        value.updatedAt >= Number.MAX_SAFE_INTEGER) throw invalid();
    return { version: VERSION, ...note, selected: value.selected, updatedAt: value.updatedAt };
  }

  function validateBackup(value) {
    if (object(value) && value.format === 'kissinger-source-research-packet') {
      if (value.version !== 1 || value.document !== 'thesis' || !object(value.collection)) throw invalid();
      value = value.collection;
    }
    if (!object(value) || value.format !== FORMAT || value.version !== VERSION ||
        (value.document !== undefined && value.document !== 'thesis') ||
        !Array.isArray(value.notes) || value.notes.length > MAX_RECORDS) throw invalid();
    const used = new Set();
    return value.notes.map(value => {
      const note = validateNote(value);
      if (used.has(note.id)) throw invalid();
      used.add(note.id);
      return note;
    });
  }

  function parseBackup(text) {
    if (typeof text !== 'string' || byteLength(text) > MAX_FILE_SIZE) throw invalid();
    try { return validateBackup(JSON.parse(text)); }
    catch { throw invalid(); }
  }

  function serializeBackup(value) {
    validateBackup(value);
    const text = JSON.stringify(value, null, 2) + '\n';
    if (byteLength(text) > MAX_FILE_SIZE) {
      throw new Error('The source collection exceeds the 5 MB import limit. No backup was created.');
    }
    return text;
  }

  function backupFor(notes, exportedAt = new Date().toISOString()) {
    return { format: FORMAT, version: VERSION, document: 'thesis', exportedAt,
      description: 'Selected original source-note identities. Import adds these notes without removing existing selections; source wording is read from the current edition.',
      notes: [...notes].map(validateNote).sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0) };
  }

  // Separate keys keep independent tab additions atomic. Explicit removals leave
  // tombstones, and failed writes remain in memory until safely retried.
  function createCollection({ notes, storage, prefix = PREFIX, now = () => Date.now() }) {
    if (!Array.isArray(notes) || typeof storage !== 'function' || typeof prefix !== 'string' ||
        !prefix || typeof now !== 'function') throw invalid();
    const current = new Map();
    for (const value of notes) {
      const note = validateNote(value);
      if (current.has(note.id)) throw invalid();
      current.set(note.id, note);
    }
    let records = new Map();
    const pending = new Map();
    let readable = false;
    let unreadable = 0;
    let damaged = new Set();
    let failure = '';
    const keyFor = id => prefix + encodeURIComponent(id);
    const serialized = value => value ? JSON.stringify(value) : null;
    const recordFor = id => pending.get(id)?.record || records.get(id);
    const available = note => current.get(note.id)?.label === note.label;
    const timestamp = (...previous) => Math.max(Math.floor(now()), ...previous.map(record => (record?.updatedAt ?? -1) + 1));

    function snapshot() {
      const result = new Map(records);
      for (const [id, value] of pending) result.set(id, value.record);
      return result;
    }

    function entries() {
      const selected = [...snapshot().values()].filter(record => record.selected);
      const order = new Map([...current.keys()].map((id, index) => [id, index]));
      selected.sort((left, right) => (order.get(left.id) ?? Infinity) - (order.get(right.id) ?? Infinity) ||
        (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
      return selected.map(record => ({ id: record.id, label: record.label, available: available(record) }));
    }

    function information() {
      const selected = entries();
      let conflicts = 0;
      for (const [id, waiting] of pending) {
        if (!damaged.has(id) && serialized(records.get(id)) !== waiting.baseline &&
            Boolean(records.get(id)?.selected) !== waiting.record.selected) conflicts++;
      }
      const count = selected.filter(note => note.available).length;
      return { readable, unreadable, pending: pending.size, conflicts, failure,
        selected: selected.length, available: count, unavailable: selected.length - count };
    }

    function refresh() {
      try {
        const source = storage();
        const length = source.length;
        if (!Number.isSafeInteger(length) || length < 0) throw invalid();
        const found = new Map(), rejectedIds = new Set();
        let rejected = 0;
        for (let index = 0; index < length; index++) {
          const key = source.key(index);
          if (typeof key !== 'string' || !key.startsWith(prefix)) continue;
          const raw = source.getItem(key);
          if (raw === null) continue;
          try {
            if (typeof raw !== 'string' || raw.length > 10000) throw invalid();
            const record = validateRecord(JSON.parse(raw));
            if (key !== keyFor(record.id) || found.size >= MAX_RECORDS) throw invalid();
            found.set(record.id, record);
          } catch {
            rejected++;
            try { rejectedIds.add(decodeURIComponent(key.slice(prefix.length))); } catch { /* Preserve malformed keys. */ }
          }
        }
        records = found;
        damaged = rejectedIds;
        readable = true;
        unreadable = rejected;
        failure = '';
      } catch {
        readable = false;
        failure = 'Browser storage could not be read. Your collection changes remain in this tab.';
      }
      return information();
    }

    function flush(ids = [...pending.keys()], { keepLocal = false } = {}) {
      if (!readable) return information();
      let source;
      try { source = storage(); }
      catch {
        readable = false;
        failure = 'Browser storage is unavailable. Your collection changes remain in this tab.';
        return information();
      }
      for (const id of ids) {
        const waiting = pending.get(id);
        if (!waiting) continue;
        try {
          const raw = source.getItem(keyFor(id));
          let saved;
          if (raw !== null) {
            if (typeof raw !== 'string' || raw.length > 10000) throw invalid();
            saved = validateRecord(JSON.parse(raw));
            if (saved.id !== id) throw invalid();
          }
          if (saved) records.set(id, saved); else records.delete(id);
          if (saved?.selected === waiting.record.selected) {
            pending.delete(id);
            continue;
          }
          if (!keepLocal && serialized(saved) !== waiting.baseline &&
              Boolean(saved?.selected) !== waiting.record.selected) continue;
          const record = saved && saved.updatedAt >= waiting.record.updatedAt
            ? validateRecord({ ...waiting.record, updatedAt: timestamp(saved, waiting.record) }) : waiting.record;
          source.setItem(keyFor(id), JSON.stringify(record));
          records.set(id, record);
          pending.delete(id);
        } catch {
          failure = 'Some collection changes could not be saved. Unreadable saved entries are not replaced; pending changes remain available for backup.';
          // One damaged entry must not prevent independent choices from saving.
        }
      }
      return information();
    }

    function prepare(changes) {
      const proposed = snapshot(), updates = [];
      for (const { note, selected } of changes) {
        const record = validateRecord({ ...note, version: VERSION, selected,
          updatedAt: timestamp(recordFor(note.id), records.get(note.id)) });
        proposed.set(note.id, record);
        updates.push([note.id, { record, baseline: serialized(records.get(note.id)) }]);
      }
      if (proposed.size > MAX_RECORDS) {
        throw new Error('The collection record limit was reached. Export a backup before adding more source notes.');
      }
      // Validate the entire prospective collection before mutating memory or
      // storage, including UTF-8 limits and unavailable historical identities.
      serializeBackup(backupFor([...proposed.values()].filter(record => record.selected)));
      return updates;
    }

    function apply(changes) {
      const updates = prepare(changes);
      for (const [id, update] of updates) pending.set(id, update);
      return flush(updates.map(([id]) => id));
    }

    function has(id) {
      const note = current.get(id), record = recordFor(id);
      return Boolean(note && record?.selected && record.label === note.label);
    }

    function set(id, selected) {
      const note = current.get(id);
      if (!note || typeof selected !== 'boolean') throw invalid();
      refresh();
      if (Boolean(recordFor(id)?.selected) === selected) return information();
      return apply([{ note, selected }]);
    }

    function add(ids) {
      if (!Array.isArray(ids)) throw invalid();
      const selected = new Map();
      for (const id of ids) {
        const note = current.get(id);
        if (!note) throw invalid();
        selected.set(id, note);
      }
      refresh();
      // A bulk action has one prospective validation, so a limit cannot leave
      // only the first few matches selected. Failed writes still stay pending.
      const changes = [...selected.values()].filter(note => !recordFor(note.id)?.selected)
        .map(note => ({ note, selected: true }));
      return changes.length ? apply(changes) : information();
    }

    function toggle(id) {
      refresh();
      return set(id, !has(id));
    }

    function remove(value) {
      refresh();
      const note = validateNote(typeof value === 'string' ? current.get(value) || recordFor(value) : value);
      const record = recordFor(note.id);
      if (!record?.selected || record.label !== note.label) return information();
      return apply([{ note, selected: false }]);
    }

    function clear() {
      refresh();
      return apply(entries().map(note => ({ note, selected: false })));
    }

    function retry({ keepLocal = false } = {}) {
      refresh();
      return flush([...pending.keys()], { keepLocal });
    }

    function exportBackup(exportedAt = new Date().toISOString()) {
      const value = backupFor(entries(), exportedAt);
      serializeBackup(value);
      return value;
    }

    function importBackup(value) {
      const incoming = typeof value === 'string' ? parseBackup(value) : validateBackup(value);
      refresh();
      let imported = 0, kept = 0, unavailableImported = 0;
      const changes = [];
      for (const note of incoming) {
        // Imports add membership; pending explicit removals remain active work.
        if (pending.has(note.id) || recordFor(note.id)?.selected) { kept++; continue; }
        changes.push({ note, selected: true });
        imported++;
        if (!available(note)) unavailableImported++;
      }
      const info = apply(changes);
      return { ...info, imported, kept, unavailableImported };
    }

    refresh();
    return { has, ids: () => [...current.keys()].filter(has), entries, set, add, toggle, remove, clear,
      refresh, retry, information, exportBackup, importBackup };
  }

  const api = { FORMAT, VERSION, PREFIX, MAX_RECORDS, MAX_FILE_SIZE, validateNote, validateRecord,
    validateBackup, parseBackup, serializeBackup, createCollection };
  globalThis.SourceCollection = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})();
