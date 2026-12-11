/* Personal question review. Each question identity has its own storage record. */
(() => {
  'use strict';
  const FORMAT = 'kissinger-study-progress';
  const VERSION = 1;
  const STATES = Object.freeze(['unreviewed', 'review', 'understood']);
  const LABELS = Object.freeze({ unreviewed: 'Unreviewed', review: 'Review again', understood: 'Understood' });
  const MAX_RECORDS = 5000;
  const MAX_FILE_SIZE = 2 * 1024 * 1024;
  const DAY = 86400000;
  const INTERVALS = [10 * 60000, ...[1, 3, 7, 14, 30, 60, 120].map(days => days * DAY)];
  const byteLength = text => new TextEncoder().encode(text).length;
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const invalid = () => new Error('This is not a valid question-progress backup. No progress was imported.');

  function identity(question) {
    if (!object(question) || typeof question.questionId !== 'string' ||
        !/^question(?:-[a-zA-Z0-9]+)*$/u.test(question.questionId) || question.questionId.length > 100 ||
        typeof question.prompt !== 'string' || !question.prompt.trim() || question.prompt.length > 20000) throw invalid();
    return encodeURIComponent(question.questionId) + ':' + encodeURIComponent(question.prompt);
  }

  function validateRecord(record) {
    identity(record);
    if (record.version !== VERSION || !STATES.includes(record.state) ||
        !Number.isSafeInteger(record.updatedAt) || record.updatedAt < 0 || record.updatedAt >= Number.MAX_SAFE_INTEGER) throw invalid();
    const result = { version: VERSION, questionId: record.questionId, prompt: record.prompt,
      state: record.state, updatedAt: record.updatedAt };
    // Scheduling is optional in v1. Validate the pair together. Never accept a
    // free-form due date that could hide a question from the queue indefinitely.
    if ('reviewStep' in record || 'reviewedAt' in record) {
      const { reviewStep, reviewedAt } = record;
      if (!Number.isSafeInteger(reviewStep) || reviewStep < 0 || reviewStep >= INTERVALS.length ||
          record.state === 'unreviewed' || (record.state === 'review') !== (reviewStep === 0) ||
          !Number.isSafeInteger(reviewedAt) || reviewedAt < 0 || reviewedAt > record.updatedAt ||
          reviewedAt + INTERVALS[reviewStep] > 8640000000000000) throw invalid();
      Object.assign(result, { reviewStep, reviewedAt });
    }
    return result;
  }

  function schedule(record) {
    if (!record || record.state === 'unreviewed') return null;
    // Existing v1 assessments start at the first interval for that choice.
    // Keep review time distinct from the merge clock, which can advance on retry.
    const step = record.reviewStep ?? (record.state === 'review' ? 0 : 1);
    const reviewedAt = record.reviewedAt ?? record.updatedAt;
    return { step, reviewedAt, dueAt: Math.min(8640000000000000, reviewedAt + INTERVALS[step]) };
  }

  function nextSchedule(previous, selected, time) {
    if (selected === 'unreviewed') return {};
    const last = schedule(previous);
    // A double click or an early reread must neither promote nor postpone a card.
    if (selected === previous?.state && last && time < last.dueAt) {
      return { reviewStep: last.step, reviewedAt: last.reviewedAt };
    }
    const step = selected === 'review' ? 0 : Math.min((last?.step ?? 0) + 1, INTERVALS.length - 1);
    return { reviewStep: step, reviewedAt: time };
  }

  function validateBackup(value) {
    if (!object(value) || value.format !== FORMAT || value.version !== VERSION ||
        !Array.isArray(value.records) || value.records.length > MAX_RECORDS) throw invalid();
    const seen = new Set();
    const records = value.records.map(entry => {
      const record = validateRecord(entry), key = identity(record);
      if (seen.has(key)) throw invalid();
      seen.add(key);
      return record;
    });
    return records;
  }

  function parseBackup(text) {
    if (typeof text !== 'string' || byteLength(text) > MAX_FILE_SIZE) throw invalid();
    try { return validateBackup(JSON.parse(text)); }
    catch { throw invalid(); }
  }

  function serializeBackup(value) {
    validateBackup(value);
    const text = JSON.stringify(value, null, 2) + '\n';
    if (byteLength(text) > MAX_FILE_SIZE) throw new Error('The progress backup exceeds the 2 MB import limit. No file was created.');
    return text;
  }

  function backupFor(records, exportedAt = new Date().toISOString()) {
    return { format: FORMAT, version: VERSION, exportedAt,
      description: 'Personal self-assessments, not grades. A mark applies only to the exact saved question ID and prompt.',
      records: [...records].sort((left, right) => identity(left).localeCompare(identity(right))) };
  }

  function counts(questions, getState) {
    const result = { total: questions.length, unreviewed: 0, review: 0, understood: 0 };
    for (const question of questions) result[getState(question)]++;
    return result;
  }

  function matches(state, filter) {
    return filter === 'all' || (filter === 'unfinished' ? state !== 'understood' : state === filter);
  }

  // Separate keys make independent question updates atomic even without Web
  // Locks. A changed prompt has a different identity and never inherits a mark.
  function createStore({ prefix, storage, questions, now = () => Date.now() }) {
    if (typeof prefix !== 'string' || !prefix || typeof storage !== 'function' || !Array.isArray(questions)) throw invalid();
    const current = new Set(questions.map(identity));
    if (current.size !== questions.length) throw invalid();
    let records = new Map();
    const pending = new Map();
    let readable = false;
    let unreadable = 0;
    let failure = '';
    const serialized = value => value ? JSON.stringify(value) : null;
    const currentRecord = key => pending.get(key)?.record || records.get(key);
    const timestamp = (time, ...previous) => Math.max(time, ...previous.map(record => (record?.updatedAt || 0) + 1));
    // Two tabs can agree on "Understood" while recording different intervals.
    const differentChoice = (saved, local) => saved?.state !== local.state ||
      (saved.reviewStep !== undefined && local.reviewStep !== undefined &&
        (saved.reviewStep !== local.reviewStep || saved.reviewedAt !== local.reviewedAt));

    function snapshot() {
      const result = new Map(records);
      for (const [key, value] of pending) result.set(key, value.record);
      return result;
    }

    function information() {
      let conflicts = 0;
      for (const [key, value] of pending) {
        if (serialized(records.get(key)) !== value.baseline && differentChoice(records.get(key), value.record)) conflicts++;
      }
      return { readable, unreadable, pending: pending.size, conflicts, failure,
        unavailable: [...snapshot().keys()].filter(key => !current.has(key)).length };
    }

    function refresh() {
      try {
        const source = storage();
        const found = new Map();
        let rejected = 0;
        for (let index = 0; index < source.length; index++) {
          const key = source.key(index);
          if (typeof key !== 'string' || !key.startsWith(prefix)) continue;
          const raw = source.getItem(key);
          if (raw === null) continue;
          try {
            const record = validateRecord(JSON.parse(raw));
            if (key !== prefix + identity(record) || found.size >= MAX_RECORDS) throw invalid();
            found.set(identity(record), record);
          } catch { rejected++; }
        }
        records = found;
        readable = true;
        unreadable = rejected;
        failure = '';
      } catch {
        readable = false;
        failure = 'Browser storage could not be read.';
      }
      return information();
    }

    function flush(keys = [...pending.keys()], { keepLocal = false } = {}) {
      if (!readable) return information();
      let source;
      try { source = storage(); }
      catch {
        readable = false;
        failure = 'Browser storage is unavailable.';
        return information();
      }
      for (const key of keys) {
        const waiting = pending.get(key);
        if (!waiting) continue;
        try {
          const raw = source.getItem(prefix + key);
          let saved;
          if (raw !== null) {
            saved = validateRecord(JSON.parse(raw));
            if (identity(saved) !== key) throw invalid();
          }
          if (saved) records.set(key, saved); else records.delete(key);
          if (waiting.imported && saved && saved.updatedAt >= waiting.record.updatedAt) {
            pending.delete(key);
            continue;
          }
          if (!keepLocal && serialized(saved) !== waiting.baseline && differentChoice(saved, waiting.record)) continue;
          const record = saved && saved.updatedAt >= waiting.record.updatedAt
            ? validateRecord({ ...waiting.record, updatedAt: timestamp(Math.floor(now()), saved, waiting.record) }) : waiting.record;
          source.setItem(prefix + key, JSON.stringify(record));
          records.set(key, record);
          pending.delete(key);
        } catch {
          failure = 'Browser storage could not save every review choice. Existing unreadable records are not replaced.';
          // One damaged saved identity must not starve independent questions
          // later in an import or retry batch. Keep only this choice pending.
          continue;
        }
      }
      return information();
    }

    function state(question) {
      return currentRecord(identity(question))?.state || 'unreviewed';
    }

    function mark(question, selected) {
      const key = identity(question);
      if (!current.has(key) || !STATES.includes(selected)) throw invalid();
      refresh();
      if (!currentRecord(key) && snapshot().size >= MAX_RECORDS) {
        throw new Error('The progress record limit was reached. Export a backup before reviewing another question.');
      }
      const previous = currentRecord(key);
      const time = Math.floor(now());
      const record = validateRecord({ questionId: question.questionId, prompt: question.prompt,
        version: VERSION, state: selected, updatedAt: timestamp(time, previous, records.get(key)),
        ...nextSchedule(previous, selected, time) });
      const proposed = snapshot();
      proposed.set(key, record);
      serializeBackup(backupFor(proposed.values()));
      pending.set(key, { record, baseline: serialized(records.get(key)) });
      return flush([key]);
    }

    function retry({ keepLocal = false } = {}) {
      refresh();
      return flush([...pending.keys()], { keepLocal });
    }

    function exportBackup(exportedAt = new Date().toISOString()) {
      const result = backupFor(snapshot().values(), exportedAt);
      serializeBackup(result);
      return result;
    }

    function importBackup(value) {
      const incoming = typeof value === 'string' ? parseBackup(value) : validateBackup(value);
      refresh();
      const combined = new Set([...snapshot().keys(), ...incoming.map(identity)]);
      if (combined.size > MAX_RECORDS) throw invalid();
      let imported = 0, kept = 0;
      const proposed = snapshot(), updates = [];
      for (const record of incoming) {
        const key = identity(record), saved = records.get(key);
        // A pending local choice is active work; importing never replaces it.
        if (pending.has(key) || (saved && saved.updatedAt >= record.updatedAt)) { kept++; continue; }
        proposed.set(key, record);
        updates.push([key, { record, baseline: serialized(saved), imported: true }]);
        imported++;
      }
      // A merged import must remain exportable with the same byte limit.
      serializeBackup(backupFor(proposed.values()));
      for (const [key, update] of updates) pending.set(key, update);
      flush(updates.map(([key]) => key));
      return { ...information(), imported, kept };
    }

    refresh();
    function dueAt(question) {
      return schedule(currentRecord(identity(question)))?.dueAt ?? null;
    }

    return { state, mark, refresh, retry, information, exportBackup, importBackup, dueAt,
      counts: subset => counts(subset || questions, state) };
  }

  const api = { FORMAT, VERSION, STATES, LABELS, MAX_RECORDS, MAX_FILE_SIZE,
    identity, validateRecord, validateBackup, parseBackup, serializeBackup, counts, matches, createStore };
  globalThis.StudyProgress = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})();
