/* Private written responses, independent of generated answers and review marks. */
(() => {
  'use strict';
  const FORMAT = 'kissinger-study-responses';
  const VERSION = 1;
  const MAX_RESPONSE = 20000;
  const MAX_RECORDS = 5000;
  const MAX_FILE_SIZE = 5 * 1024 * 1024;
  const SUMMARY = 'henry_a_kissinger_the_meaning_of_history_reflections_on_spengler_toynbee_and_kant_0aa02530_pdf_summary.html';
  const CANONICAL = 'https://dicklesworthstone.github.io/kissinger_undergraduate_thesis/';
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const bytes = text => new TextEncoder().encode(text).length;
  const invalid = () => new Error('Choose a valid written-response backup. No responses were imported.');
  const signature = record => record ? JSON.stringify(record) : null;

  function identity(question) {
    if (!object(question) || typeof question.questionId !== 'string' ||
        !/^question(?:-[a-zA-Z0-9]+)*$/u.test(question.questionId) || question.questionId.length > 100 ||
        typeof question.prompt !== 'string' || !question.prompt.trim() || question.prompt.length > 20000) throw invalid();
    return encodeURIComponent(question.questionId) + ':' + encodeURIComponent(question.prompt);
  }

  function details(question) {
    identity(question);
    if (typeof question.answerId !== 'string' || !/^answer(?:-[a-zA-Z0-9]+)*$/u.test(question.answerId) ||
        question.answerId.length > 100 || typeof question.title !== 'string' ||
        !question.title.trim() || question.title.length > 500) throw invalid();
    return { questionId: question.questionId, prompt: question.prompt, title: question.title, answerId: question.answerId,
      source: SUMMARY + '#' + encodeURIComponent(question.questionId),
      answer: SUMMARY + '#' + encodeURIComponent(question.answerId) };
  }

  function validateRecord(record) {
    const question = details(record);
    if (record.version !== VERSION || record.source !== question.source || record.answer !== question.answer ||
        typeof record.response !== 'string' || record.response.length > MAX_RESPONSE ||
        !Number.isSafeInteger(record.updatedAt) || record.updatedAt < 0 || record.updatedAt >= Number.MAX_SAFE_INTEGER) throw invalid();
    return { version: VERSION, ...question, response: record.response, updatedAt: record.updatedAt };
  }

  function validateBackup(value) {
    if (!object(value) || value.format !== FORMAT || value.version !== VERSION ||
        !Array.isArray(value.records) || value.records.length > MAX_RECORDS) throw invalid();
    const seen = new Set();
    return value.records.map(entry => {
      const record = validateRecord(entry), key = identity(record);
      if (seen.has(key)) throw invalid();
      seen.add(key);
      return record;
    });
  }

  function parseBackup(text) {
    if (typeof text !== 'string' || bytes(text) > MAX_FILE_SIZE) throw invalid();
    try { return validateBackup(JSON.parse(text)); } catch { throw invalid(); }
  }

  function backupFor(records, exportedAt = new Date().toISOString()) {
    return { format: FORMAT, version: VERSION, exportedAt,
      description: 'Personal written responses, separate from generated answers. Each response belongs only to its exact saved question ID and prompt.',
      records: [...records].sort((left, right) => identity(left).localeCompare(identity(right))).map(record => ({ ...record })) };
  }

  function serializeBackup(value) {
    let records;
    try { records = validateBackup(value); }
    catch { throw new Error('A response cannot be restored from this backup. Keep responses within 20,000 characters, or export Markdown to retain all your writing.'); }
    const text = JSON.stringify(backupFor(records, value.exportedAt), null, 2) + '\n';
    if (bytes(text) > MAX_FILE_SIZE) throw new Error('The response backup exceeds the 5 MB import limit. Export Markdown to retain all your writing.');
    return text;
  }

  function markdown(records, questions) {
    const current = new Set(questions.map(identity));
    const lines = ['# Written responses — The Meaning of History', '',
      'These are your own responses to the generated study questions, not answers supplied by the edition.', ''];
    for (const record of records) {
      if (!record.response) continue;
      const known = current.has(identity(record));
      // A fence longer than every run in the response preserves the complete
      // writing literally, including Markdown or HTML copied into an answer.
      const tick = String.fromCharCode(96);
      const runs = record.response.match(new RegExp(tick + '+', 'gu')) || [];
      const fence = tick.repeat(runs.reduce((longest, run) => Math.max(longest, run.length + 1), 3));
      const plain = value => value.replace(/[\\*_#[\]<>]/gu, character => '\\' + character);
      lines.push('## ' + plain(record.title), '',
        ...record.prompt.split('\n').map(line => '> ' + plain(line)), '',
        known ? 'Question wording matches the current study guide.'
          : 'Saved question wording is no longer in this study guide. The response is preserved below; source links open the current edition.', '',
        '[Read question in context](' + CANONICAL + record.source + ') · [Read generated answer](' + CANONICAL + record.answer + ')', '',
        '**Your response**', '', fence + 'text', record.response, fence, '');
    }
    if (!records.some(record => record.response)) lines.push('No written responses yet.', '');
    return lines.join('\n');
  }

  // One key per exact question avoids replacing another question's writing.
  // Pending drafts retain the version the editor displayed, so a late storage
  // event cannot silently turn another tab's saved answer into our baseline.
  function createStore({ prefix, storage, questions, now = () => Date.now() }) {
    if (typeof prefix !== 'string' || !prefix || typeof storage !== 'function' || !Array.isArray(questions)) throw invalid();
    const current = new Set(questions.map(question => identity(details(question))));
    if (current.size !== questions.length) throw invalid();
    let records = new Map();
    const pending = new Map();
    // Keep the last version this tab wrote. Web Locks serialize supported
    // browsers; this also recovers an interleaved overwrite when locks are not
    // available, including after the reader has moved to another question.
    const recent = new Map();
    let readable = false, unreadable = 0, failure = '';
    const timestamp = (...previous) => Math.max(0, Math.floor(now()), ...previous.map(record => (record?.updatedAt || 0) + 1));
    const snapshot = () => {
      const result = new Map(records);
      for (const [key, waiting] of pending) result.set(key, waiting.record);
      return result;
    };
    const conflict = (key, waiting) => signature(records.get(key)) !== waiting.baseline &&
      (records.get(key)?.response || '') !== waiting.record.response;

    function information() {
      const all = [...snapshot().entries()];
      return { readable, unreadable, failure, pending: pending.size,
        conflicts: [...pending].filter(([key, waiting]) => conflict(key, waiting)).length,
        written: all.filter(([, record]) => record.response.trim()).length,
        unavailable: all.filter(([key, record]) => record.response && !current.has(key)).length };
    }

    function refresh() {
      try {
        const source = storage(), found = new Map();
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
        records = found; readable = true; unreadable = rejected; failure = '';
        for (const [key, record] of recent) {
          const saved = records.get(key);
          if (!pending.has(key) && signature(saved) !== signature(record) &&
              (saved?.response || '') !== record.response) {
            pending.set(key, { record: { ...record }, baseline: signature(record) });
          }
        }
      } catch {
        readable = false;
        failure = 'Browser storage could not be read. Keep this tab open or export your writing.';
      }
      return information();
    }

    function view(question) {
      const key = identity(question), waiting = pending.get(key), saved = records.get(key);
      return { response: waiting?.record.response ?? saved?.response ?? '',
        baseline: waiting ? waiting.baseline : signature(saved), saved: saved ? { ...saved } : null,
        revision: signature(waiting?.record || saved),
        pending: Boolean(waiting), conflict: Boolean(waiting && conflict(key, waiting)),
        imported: Boolean(waiting?.imported),
        error: waiting?.error || '' };
    }

    function edit(question, response, baseline = view(question).baseline) {
      const key = identity(question);
      if (!current.has(key) || typeof response !== 'string' ||
          (baseline !== null && typeof baseline !== 'string')) throw invalid();
      const previous = pending.get(key);
      // Keep even an over-limit draft in memory. Validation happens before a
      // durable write; Markdown export can always recover its complete text.
      const record = { version: VERSION, ...details(question), response,
        updatedAt: timestamp(previous?.record, records.get(key)) };
      pending.set(key, { record, baseline: previous ? previous.baseline : baseline });
      return view(question);
    }

    function flush(keys, { keepLocal = false } = {}) {
      if (!readable) return information();
      let source;
      try { source = storage(); } catch { readable = false; return information(); }
      for (const key of keys) {
        const waiting = pending.get(key);
        if (!waiting) continue;
        try {
          const raw = source.getItem(prefix + key);
          const saved = raw === null ? null : validateRecord(JSON.parse(raw));
          if (saved && identity(saved) !== key) throw invalid();
          if (saved) records.set(key, saved); else records.delete(key);
          if (waiting.imported && saved && saved.updatedAt >= waiting.record.updatedAt) {
            pending.delete(key); continue;
          }
          if (!keepLocal && conflict(key, waiting)) continue;
          if (waiting.record.response.length > MAX_RESPONSE) {
            throw new Error('This response exceeds 20,000 characters. Shorten it to save, or export Markdown to keep the complete draft.');
          }
          const record = validateRecord({ ...waiting.record,
            updatedAt: saved && saved.updatedAt >= waiting.record.updatedAt
              ? timestamp(saved, waiting.record) : waiting.record.updatedAt });
          const proposed = new Map(records); proposed.set(key, record);
          serializeBackup(backupFor(proposed.values()));
          source.setItem(prefix + key, JSON.stringify(record));
          records.set(key, record); recent.set(key, record); pending.delete(key);
        } catch (error) {
          waiting.error = waiting.record.response.length > MAX_RESPONSE ? error.message
            : 'This response is only in this tab. Retry saving or export it before leaving.';
          failure = waiting.error;
        }
      }
      return information();
    }

    function save(question, options = {}) {
      refresh();
      return flush([identity(question)], options);
    }

    function retry() {
      refresh();
      return flush([...pending.keys()]);
    }

    function useSaved(question) {
      refresh();
      if (readable) { pending.delete(identity(question)); recent.delete(identity(question)); }
      return view(question);
    }

    function exportBackup(exportedAt = new Date().toISOString()) {
      const result = backupFor(snapshot().values(), exportedAt);
      serializeBackup(result);
      return result;
    }

    function exportMarkdown() {
      return markdown([...snapshot().values()].sort((left, right) => identity(left).localeCompare(identity(right))), questions);
    }

    function importBackup(value) {
      const incoming = typeof value === 'string' ? parseBackup(value) : validateBackup(value);
      refresh();
      const proposed = snapshot(), updates = [];
      let imported = 0, kept = 0;
      for (const record of incoming) {
        const key = identity(record), saved = records.get(key);
        if (pending.has(key) || (saved && saved.updatedAt >= record.updatedAt)) { kept++; continue; }
        proposed.set(key, record);
        updates.push([key, { record, baseline: signature(saved), imported: true }]);
        imported++;
      }
      // Validate the entire merge before changing any in-memory or saved entry.
      serializeBackup(backupFor(proposed.values()));
      for (const [key, waiting] of updates) {
        // Choosing an import adopts its version in place of a clean local one.
        // A later failed write must not resurrect the pre-import editor text.
        recent.delete(key); pending.set(key, waiting);
      }
      flush(updates.map(([key]) => key));
      return { ...information(), imported, kept };
    }

    refresh();
    return { view, edit, save, retry, useSaved, refresh, information, exportBackup, exportMarkdown, importBackup,
      entries: () => [...snapshot()].map(([key, record]) => ({ record: { ...record }, current: current.has(key),
        pending: pending.has(key), conflict: Boolean(pending.has(key) && conflict(key, pending.get(key))) })) };
  }


  function initialize({ document, questions, practice, panel, openQuestion }) {
    if (!document || !practice || !panel) return null;
    const win = document.defaultView;
    const prefix = 'kissinger:study-responses:v1:' + win.location.pathname + ':';
    const store = createStore({ prefix, storage: () => win.localStorage, questions });
    const editor = document.createElement('section');
    editor.id = 'study-response-editor';
    editor.className = 'study-response-editor';
    editor.hidden = true;
    editor.setAttribute('aria-labelledby', 'study-response-title');
    editor.innerHTML = '<h3 id="study-response-title">Your response</h3>' +
      '<p id="study-response-help">Write your own interpretation before revealing the generated answer. Writing saves on this device; a backup lets you keep it or move it to another browser.</p>' +
      '<label for="study-response-text">Your written response</label>' +
      '<textarea id="study-response-text" rows="8" spellcheck="true" aria-describedby="study-response-help study-response-status study-response-length"></textarea>' +
      '<pre id="study-response-print" class="study-response-print" aria-hidden="true"></pre>' +
      '<p id="study-response-length" class="study-response-length"></p>' +
      '<p id="study-response-status" role="status" aria-live="polite"></p>' +
      '<div class="study-response-actions"><button id="study-response-save" type="button">Save response now</button>' +
      '<button id="study-response-revert" type="button" hidden>Revert to saved response</button>' +
      '<button id="study-response-backup" type="button">Back up responses</button>' +
      '<button id="study-response-markdown" type="button">Export all writing</button></div>' +
      '<section id="study-response-conflict" class="study-response-conflict" aria-labelledby="study-response-conflict-title" hidden>' +
      '<h4 id="study-response-conflict-title">Another saved response is available</h4>' +
      '<p>Your draft is still in the editor. Compare it with the saved response before choosing which to keep.</p>' +
      '<h5>Saved response</h5><pre id="study-response-saved-text"></pre>' +
      '<div class="study-response-actions"><button id="study-response-use-saved" type="button">Use saved response</button>' +
      '<button id="study-response-keep-mine" type="button">Keep my response</button></div></section>';
    practice.querySelector('#study-practice-reveal').before(editor);
    const byId = id => document.getElementById(id);
    const input = byId('study-response-text'), status = byId('study-response-status');
    const save = byId('study-response-save'), revert = byId('study-response-revert');
    const conflictPanel = byId('study-response-conflict');
    const count = byId('study-responses-count'), message = byId('study-responses-message');
    const retry = byId('study-responses-retry'), file = byId('study-responses-file');
    const list = byId('study-responses-list');
    const ordered = new Map(questions.map((question, index) => [identity(question), index]));
    let active = null, baseline = null, timer = null, notice = '', listVersion = '', importing = false;

    function update({ replaceEditor = false } = {}) {
      const info = store.information();
      count.textContent = info.written + ' written ' + (info.written === 1 ? 'response' : 'responses') +
        (info.pending ? ' · ' + info.pending + ' awaiting save' : '');
      const messages = [];
      if (notice) messages.push(notice);
      if (!info.readable) messages.push('Browser storage is unavailable. Keep this tab open or export your writing before leaving.');
      else if (info.pending) messages.push('Some writing is only in this tab. Retry saving or export a backup.');
      else if (info.written) messages.push('Your responses are saved on this device. Export a backup to keep a separate copy.');
      if (info.conflicts) messages.push('Saved writing changed elsewhere. Open an affected response below to choose which version to keep.');
      if (info.unavailable) messages.push(info.unavailable + ' ' + (info.unavailable === 1 ? 'response belongs' : 'responses belong') +
        ' to older or removed questions. Both exports retain the original prompts and writing.');
      if (info.unreadable) messages.push(info.unreadable + ' saved ' + (info.unreadable === 1 ? 'record could' : 'records could') +
        ' not be read. The existing data has been left intact.');
      message.textContent = messages.join(' ');
      retry.hidden = !info.pending;
      const available = store.entries().filter(entry => entry.current && (entry.record.response.trim() || entry.pending))
        .sort((left, right) => ordered.get(identity(left.record)) - ordered.get(identity(right.record)));
      const version = JSON.stringify(available.map(entry => [identity(entry.record), entry.pending, entry.conflict]));
      if (version !== listVersion) {
        listVersion = version;
        list.replaceChildren();
        for (const entry of available) {
          const item = document.createElement('li'), button = document.createElement('button');
          button.type = 'button';
          button.textContent = 'Open ' + entry.record.title + (entry.conflict ? ' · choose a saved version' : entry.pending ? ' · unsaved writing' : '');
          button.addEventListener('click', () => openQuestion(entry.record));
          const prompt = document.createElement('span');
          prompt.textContent = entry.record.prompt;
          item.append(button, prompt); list.append(item);
        }
      }
      list.hidden = !available.length;
      if (!active) return;
      const current = store.view(active);
      if (replaceEditor || current.imported || !current.pending) {
        if (input.value !== current.response) input.value = current.response;
        baseline = current.baseline;
      }
      byId('study-response-print').textContent = input.value || 'No written response yet.';
      byId('study-response-length').textContent = input.value.length.toLocaleString('en-US') + ' of 20,000 characters for saving';
      status.textContent = current.conflict ? 'Your draft and the saved response differ. Choose a version below; neither has been silently replaced.'
        : current.error || (current.pending
          ? (info.readable ? 'Your changes are waiting to save.' : 'This response is only in this tab. Export it or retry saving before leaving.')
          : current.saved ? 'Response saved on this device.' : 'No written response yet. Your writing saves as you work.');
      save.disabled = !current.pending || current.conflict;
      revert.hidden = !current.pending || current.conflict;
      conflictPanel.hidden = !current.conflict;
      if (current.conflict) byId('study-response-saved-text').textContent =
        current.saved?.response || 'The response was cleared elsewhere.';
    }

    function withStorageLock(operation) {
      const locks = win.navigator?.locks;
      return typeof locks?.request === 'function' ? locks.request(prefix, operation) : operation();
    }

    function change(operation, after = () => update()) {
      const failed = () => { notice = 'Saving is unavailable right now. Keep this tab open, retry, or export your writing.'; update(); };
      try {
        const result = withStorageLock(operation);
        if (result && typeof result.then === 'function') result.then(after, failed);
        else after(result);
      } catch { failed(); }
    }

    function persist(question = active, options = {}) {
      if (!question || importing) return;
      win.clearTimeout(timer); timer = null;
      // A save queued before an import must still leave that draft protected
      // when it eventually gets the lock. The import's final retry saves it.
      change(() => importing ? undefined : store.save(question, options));
    }

    function syncSaved() {
      store.refresh();
      if (active) {
        const current = store.view(active);
        if (!current.pending && current.baseline !== baseline && current.response !== input.value &&
            document.activeElement === input) {
          // Preserve what this editor displayed, even if the storage event
          // reached us immediately before its first input event.
          store.edit(active, input.value, baseline);
        } else if (!current.pending) {
          input.value = current.response; baseline = current.baseline;
        }
      }
      update();
    }

    function download(text, name, type) {
      const url = win.URL.createObjectURL(new win.Blob([text], { type }));
      const link = document.createElement('a');
      link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
      win.setTimeout(() => win.URL.revokeObjectURL(url), 1000);
    }

    function exportJSON() {
      try {
        syncSaved();
        const backup = store.exportBackup();
        download(serializeBackup(backup), 'kissinger-written-responses.json', 'application/json;charset=utf-8');
        notice = 'Exported ' + backup.records.length + ' responses, including older question versions and current drafts held only in this tab.';
      } catch (error) { notice = error.message; }
      update();
    }

    function exportWriting() {
      try {
        syncSaved();
        download(store.exportMarkdown(), 'kissinger-written-responses.md', 'text/markdown;charset=utf-8');
        notice = 'Exported the complete prompts, your writing, and source links, including older question versions and unsaved drafts.';
      } catch (error) { notice = error.message; }
      update();
    }

    input.addEventListener('input', () => {
      if (!active) return;
      notice = '';
      store.edit(active, input.value, baseline);
      update();
      win.clearTimeout(timer);
      const question = active;
      if (!importing) timer = win.setTimeout(() => persist(question), 300);
    });
    save.addEventListener('click', () => persist());
    function useSaved() {
      win.clearTimeout(timer); timer = null;
      const question = active;
      const expected = store.view(question).revision;
      let discarded = false;
      change(() => {
        if (importing || store.view(question).revision !== expected) {
          notice = 'Your writing changed while this choice was waiting. Your latest draft has been kept; choose again if you want to replace it.';
          return;
        }
        store.useSaved(question); discarded = true;
      }, () => {
        update({ replaceEditor: discarded && active === question });
        if (discarded && active === question) input.focus();
      });
    }
    revert.addEventListener('click', useSaved);
    byId('study-response-use-saved').addEventListener('click', useSaved);
    byId('study-response-keep-mine').addEventListener('click', () => {
      persist(active, { keepLocal: true }); input.focus();
    });
    retry.addEventListener('click', () => {
      if (importing) return;
      win.clearTimeout(timer); timer = null; change(() => importing ? undefined : store.retry());
    });
    for (const id of ['study-responses-export-json', 'study-response-backup']) byId(id).addEventListener('click', exportJSON);
    for (const id of ['study-responses-export-markdown', 'study-response-markdown']) byId(id).addEventListener('click', exportWriting);
    const importButton = byId('study-responses-import');
    importButton.addEventListener('click', () => file.click());
    file.addEventListener('change', async () => {
      const selected = file.files?.[0];
      if (!selected) return;
      importButton.disabled = true; importing = true;
      // Keep pending writing protected throughout the asynchronous file read.
      // Autosaving it here would let a newer import replace an active draft.
      win.clearTimeout(timer); timer = null;
      try {
        if (selected.size > MAX_FILE_SIZE) throw new Error('This response backup exceeds 5 MB. No writing was imported.');
        const text = await selected.text();
        await withStorageLock(() => {
          // The reader may have edited or moved questions while the file or
          // lock was pending. Only a draft already here before the import gets
          // to keep the editor; imported writing may itself be awaiting save.
          const question = active;
          const hadDraft = Boolean(question && store.view(question).pending);
          const result = store.importBackup(text);
          notice = 'Imported ' + result.imported + ' newer response versions; kept ' + result.kept + ' newer or unsaved local responses.';
          update({ replaceEditor: Boolean(question && question === active && !hadDraft) });
        });
      } catch (error) { notice = error.message; update(); }
      finally {
        importButton.disabled = false; importing = false; file.value = '';
        change(() => importing ? undefined : store.retry());
      }
    });
    win.addEventListener('storage', event => {
      if (event.key === null || event.key?.startsWith(prefix)) syncSaved();
    });
    win.addEventListener('pageshow', syncSaved);
    win.addEventListener('beforeunload', event => {
      persist();
      if (store.information().pending) { event.preventDefault(); event.returnValue = ''; }
    });
    win.addEventListener('pagehide', () => persist());
    panel.hidden = false;
    update();
    return {
      open(question) {
        persist();
        store.refresh(); active = question;
        editor.hidden = false; update({ replaceEditor: true });
      },
      close() {
        persist(); active = null; editor.hidden = true; update();
      },
    };
  }

  const api = { FORMAT, VERSION, MAX_RESPONSE, MAX_RECORDS, MAX_FILE_SIZE, SUMMARY, CANONICAL,
    identity, details, validateRecord, validateBackup, parseBackup, serializeBackup, markdown, createStore, initialize };
  globalThis.StudyResponses = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})();

